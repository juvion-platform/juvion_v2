/**
 * 012 Phase 0 — who may see a result, and when a result is official.
 *
 * Until ExamSession/ResultVersion land (Phases 1 and 5), a semester result is the
 * unit of publication: a grade card, backlog or revaluation row is official only
 * when the student's SemesterResult for that semester is `published`, and it is
 * frozen once that result is `approved` or `published`.
 */
import { Types } from 'mongoose';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { ResultVersion } from '../../models/academic-ops/ResultVersion';
import { Student } from '../../models/people/Student';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { applyAuthScope, scopeNarrows } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';

export const RESULT_LOCKED_STATUSES = ['approved', 'published'] as const;

/** Students and parents: they see only official results. */
export function isSelfScoped(scope?: AuthScope): boolean {
  return !!scope?.selfOnly;
}

/** `{ studentId, semesterId }` pairs whose semester result is published. */
async function publishedPairs(collegeId: string, studentFilter: unknown): Promise<Array<{ studentId: Types.ObjectId; semesterId: Types.ObjectId }>> {
  const rows = await SemesterResult.find({
    collegeId,
    $or: [{ status: 'published' }, { publishedVersionId: { $exists: true, $ne: null } }],
    ...(studentFilter !== undefined ? { studentId: studentFilter } : {}),
  })
    .select('studentId semesterId')
    .lean();
  return rows.map((r) => ({ studentId: r.studentId as unknown as Types.ObjectId, semesterId: r.semesterId as unknown as Types.ObjectId }));
}

/**
 * Narrow a self-scoped list of per-(student, semester) rows to published semesters.
 * Call after applyAuthScope, which has already pinned `studentId` to the caller.
 */
export async function restrictToPublished(filter: Record<string, unknown>, collegeId: string, scope?: AuthScope): Promise<void> {
  if (!isSelfScoped(scope)) return;
  // A self-scoped caller without a resolved student (parents today) sees nothing; never load the college.
  const pairs = scope?.studentId ? await publishedPairs(collegeId, new Types.ObjectId(scope.studentId)) : [];
  const clause = pairs.length ? { $or: pairs.map((p) => ({ studentId: p.studentId, semesterId: p.semesterId })) } : { _id: { $in: [] } };
  filter.$and = [...((filter.$and as unknown[]) ?? []), clause];
}

/** 404 unless the caller's scope reaches this student (find() bypasses the by-id scope plugin). */
export async function assertStudentVisible(collegeId: string, studentId: string, scope?: AuthScope): Promise<void> {
  if (!Types.ObjectId.isValid(studentId)) throw new AppError(404, 'Student not found');
  const filter: Record<string, unknown> = { _id: studentId, collegeId };
  if (scope && scopeNarrows(scope)) applyAuthScope(filter, scope, { departmentField: 'branchId', selfField: 'personId' });
  if (!(await Student.exists(filter))) throw new AppError(404, 'Student not found');
}

/** 409 when the student's result for the semester is approved or published. */
export async function assertResultNotLocked(collegeId: string, studentId: unknown, semesterId: unknown): Promise<void> {
  if (!studentId || !semesterId) return;
  const locked = await SemesterResult.exists({ collegeId, studentId, semesterId, status: { $in: RESULT_LOCKED_STATUSES } });
  if (locked) throw new AppError(409, 'This semester result is approved or published; it can be changed only through a result correction.');
}

/** Student ids (strings) whose result for the semester is locked. */
export async function lockedStudentIds(collegeId: string, semesterId: string): Promise<Set<string>> {
  const rows = await SemesterResult.find({ collegeId, semesterId, status: { $in: RESULT_LOCKED_STATUSES } }).select('studentId').lean();
  return new Set(rows.map((r) => String(r.studentId)));
}

/** Admin override (P1): an admin/super admin approving or publishing must say why. */
export function overrideReason(role: string | undefined, reason: unknown): string | undefined {
  if (role !== 'admin' && role !== 'super_admin') return undefined;
  if (typeof reason !== 'string' || reason.trim().length < 10 || reason.length > 500) {
    throw new AppError(400, 'An administrator approving or publishing results must give a reason (10–500 characters).');
  }
  return reason.trim();
}

/**
 * 012 Data M2 — when grade cards or regular external marks change under a result in
 * `board_review`, its reviewed figures are stale, so atomically reopen it to `computed`.
 * `approved` and `published` results are never matched here (status filter is exact).
 */
export async function reopenBoardReviewResults(
  collegeId: string,
  pairs: Array<{ studentId?: unknown; semesterId?: unknown }>,
  performedBy: string,
  reason: string,
): Promise<number> {
  const bySemester = new Map<string, Set<string>>();
  for (const p of pairs) {
    if (!p.studentId || !p.semesterId) continue;
    const sem = String(p.semesterId);
    const set = bySemester.get(sem) ?? new Set<string>();
    set.add(String(p.studentId));
    bySemester.set(sem, set);
  }
  let totalReopened = 0;
  for (const [semesterId, studentSet] of bySemester) {
    const studentIds = [...studentSet];
    if (!studentIds.length) continue;
    const targetRows = await SemesterResult.find({
      collegeId,
      semesterId,
      status: { $in: ['dept_verified', 'board_review'] },
      studentId: { $in: studentIds },
    })
      .select('_id')
      .lean();
    if (!targetRows.length) continue;
    const targetIds = targetRows.map((r) => r._id);
    const res = await SemesterResult.updateMany(
      { _id: { $in: targetIds }, collegeId, status: { $in: ['dept_verified', 'board_review'] } },
      {
        $set: { status: 'computed' },
        $unset: { deptVerifiedBy: 1, deptVerifiedAt: 1, boardReviewedBy: 1, boardReviewedAt: 1, boardDecision: 1 },
      },
    );
    const count = res.modifiedCount ?? 0;
    if (count > 0) {
      await ResultVersion.updateMany(
        { collegeId, semesterResultId: { $in: targetIds }, status: { $in: ['dept_verified', 'board_review'] } },
        {
          $set: { status: 'computed' },
          $unset: {
            verifiedBy: 1,
            verifiedByName: 1,
            verifiedAt: 1,
            boardReviewedBy: 1,
            boardReviewedByName: 1,
            boardReviewedAt: 1,
            boardDecision: 1,
          },
        },
      );
      totalReopened += count;
      await createAuditLog({
        collegeId,
        entityType: 'SemesterResult',
        entityId: semesterId,
        entityName: `Board review reopened (${reason}) - ${semesterId}`,
        action: 'update',
        changes: [{ field: 'status', displayName: 'Result status', oldValue: 'board_review', newValue: `computed (${count} records)` }],
        performedBy,
      });
    }
  }
  return totalReopened;
}

/**
 * 012 — student ids visible to a narrowed caller (`departmentOnly` or `assignedVia`).
 * Returns `undefined` when the caller has college-wide scope.
 */
export async function scopedStudentIds(collegeId: string, scope?: AuthScope): Promise<string[] | undefined> {
  if (!scope || !scopeNarrows(scope)) return undefined;
  const studentFilter: Record<string, unknown> = { collegeId };
  applyAuthScope(studentFilter, scope, { departmentField: 'branchId', selfField: 'personId' });
  const rows = await Student.find(studentFilter).select('_id').lean();
  return rows.map((r) => String(r._id));
}

/** Intersect optional explicit `studentIds` with optional `scopedStudentIds` result. */
export function intersectStudentIds(explicit: string[] | undefined, scoped: string[] | undefined): string[] | undefined {
  if (!explicit) return scoped;
  if (!scoped) return explicit;
  const allowed = new Set(scoped.map(String));
  return explicit.filter((id) => allowed.has(String(id)));
}

/** 403 if any supplied student id is outside a narrowed caller's department/assigned/self scope. */
export async function assertStudentsInScope(collegeId: string, studentIds: string[], scope?: AuthScope): Promise<void> {
  const allowed = await scopedStudentIds(collegeId, scope);
  if (allowed === undefined) return;
  const allowedSet = new Set(allowed);
  if (studentIds.some((id) => !allowedSet.has(String(id)))) {
    throw new AppError(403, 'One or more students are outside your department or assigned scope.');
  }
}
