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
import { Student } from '../../models/people/Student';
import { AppError } from '../../middleware/errorHandler';
import { applyAuthScope, scopeNarrows } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';

export const RESULT_LOCKED_STATUSES = ['approved', 'published'] as const;

/** Students and parents: they see only official results. */
export function isSelfScoped(scope?: AuthScope): boolean {
  return !!scope?.selfOnly;
}

/** `{ studentId, semesterId }` pairs whose semester result is published. */
async function publishedPairs(collegeId: string, studentFilter: unknown): Promise<Array<{ studentId: Types.ObjectId; semesterId: Types.ObjectId }>> {
  const rows = await SemesterResult.find({ collegeId, status: 'published', ...(studentFilter !== undefined ? { studentId: studentFilter } : {}) })
    .select('studentId semesterId').lean();
  return rows.map((r) => ({ studentId: r.studentId as unknown as Types.ObjectId, semesterId: r.semesterId as unknown as Types.ObjectId }));
}

/**
 * Narrow a self-scoped list of per-(student, semester) rows to published semesters.
 * Call after applyAuthScope, which has already pinned `studentId` to the caller.
 */
export async function restrictToPublished(filter: Record<string, unknown>, collegeId: string, scope?: AuthScope): Promise<void> {
  if (!isSelfScoped(scope)) return;
  const pairs = await publishedPairs(collegeId, scope?.studentId ? new Types.ObjectId(scope.studentId) : undefined);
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
