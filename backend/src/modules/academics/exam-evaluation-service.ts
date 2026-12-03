import crypto from 'crypto';
import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { Course } from '../../models/academic-ops/Course';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamAttendance } from '../../models/academic-ops/ExamAttendance';
import { ExamBooklet } from '../../models/academic-ops/ExamBooklet';
import { Evaluator } from '../../models/academic-ops/Evaluator';
import { QuestionPaper } from '../../models/academic-ops/QuestionPaper';
import { ExamScript } from '../../models/academic-ops/ExamScript';
import { EvaluatorAllocation } from '../../models/academic-ops/EvaluatorAllocation';
import { ExternalMark, type ExternalMarkStatus } from '../../models/academic-ops/ExternalMark';
import { Student } from '../../models/people/Student';
import { User } from '../../models/User';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertResultNotLocked, reopenBoardReviewResults } from './result-visibility';
import { parseMarksSpreadsheet } from '../../shared/storage/exam-spreadsheet-parser';

export interface EvalActor {
  userId?: string;
  userName: string;
  personId?: string;
  role?: string;
}

function toOid(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, `Invalid ${label}`);
  return new Types.ObjectId(id);
}

function generateDummyCode(sessionCode: string): string {
  const prefix = sessionCode.replace(/[^A-Z0-9]/gi, '').slice(-6).toUpperCase() || 'EXAM';
  return `SCR-${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export function resolveAuthoritativeExternalMax(
  course: { type?: string },
  version: { maxMarks?: number; externalWeightage?: number; practicalWeightage?: number },
): number {
  const baseMax = Number(version.maxMarks ?? 100);
  if ((course.type === 'lab' || course.type === 'project') && Number(version.practicalWeightage ?? 0) > 0) {
    return Math.max(1, Math.round((baseMax * Number(version.practicalWeightage)) / 100));
  }
  const extPct = Number(version.externalWeightage ?? 70);
  return Math.max(1, extPct > 0 ? Math.round((baseMax * extPct) / 100) : baseMax);
}

export function computeExternalMarkResult(
  marksObtained: number,
  maxMarks: number,
  markStatus: ExternalMarkStatus,
  externalMinPercent = 35,
): 'pass' | 'fail' | 'absent' | 'withheld' {
  if (markStatus === 'absent') return 'absent';
  if (markStatus === 'withheld' || markStatus === 'malpractice') return 'withheld';
  if (markStatus === 'not_entered') return 'fail';
  const pct = maxMarks > 0 ? (marksObtained / maxMarks) * 100 : 0;
  return pct >= externalMinPercent ? 'pass' : 'fail';
}

async function resolveActorEvaluator(collegeId: string, actor: EvalActor) {
  const collegeOid = new Types.ObjectId(collegeId);
  let effectivePersonId = actor.personId && Types.ObjectId.isValid(actor.personId) ? actor.personId : undefined;
  let email: string | undefined;
  if ((!effectivePersonId || !email) && actor.userId && Types.ObjectId.isValid(actor.userId)) {
    const usr = await User.findOne({ _id: actor.userId, collegeId: collegeOid }).select('personId email').lean();
    if (!effectivePersonId && usr?.personId) effectivePersonId = String(usr.personId);
    if (usr?.email) email = usr.email;
  }
  if (effectivePersonId) {
    const byPerson = await Evaluator.findOne({ collegeId: collegeOid, personId: new Types.ObjectId(effectivePersonId), status: 'active' }).lean();
    if (byPerson) return byPerson;
  }
  if (email) {
    const byEmail = await Evaluator.findOne({ collegeId: collegeOid, email, status: 'active' }).lean();
    if (byEmail) return byEmail;
  }
  return null;
}

async function syncAllocationProgress(collegeId: string, allocationIds: unknown[]) {
  const uniqueIds = Array.from(new Set(allocationIds.filter(Boolean).map(String)));
  for (const allocId of uniqueIds) {
    const alloc = await EvaluatorAllocation.findOne({ _id: allocId, collegeId }).lean();
    if (!alloc || alloc.status === 'revoked') continue;
    const completed = await ExamScript.countDocuments({
      collegeId,
      evaluatorAllocationId: alloc._id,
      evaluationStatus: { $in: ['marks_entered', 'verified', 'moderated', 'locked'] },
    });
    const nextStatus =
      alloc.assignedCount > 0 && completed >= alloc.assignedCount
        ? 'completed'
        : completed > 0
          ? 'in_progress'
          : 'assigned';
    await EvaluatorAllocation.updateOne(
      { _id: alloc._id, collegeId },
      {
        $set: {
          completedCount: completed,
          status: nextStatus,
          estimatedHonorarium: Number((completed * (alloc.honorariumPerScriptSnapshot ?? 0)).toFixed(2)),
        },
      },
    );
  }
}

export async function generateAnonymousScriptsForSession(
  collegeId: string,
  input: { examSessionId: string; courseId?: string },
  actor: EvalActor,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const regQuery: Record<string, unknown> = {
    collegeId,
    examSessionId: sessionOid,
    status: { $in: ['approved', 'appeared', 'registered'] },
  };
  if (input.courseId) {
    regQuery.courseId = toOid(input.courseId, 'courseId');
  }

  const regs = await ExamRegistration.find(regQuery).lean();
  if (regs.length === 0) {
    throw new AppError(400, 'No active exam registrations found to generate anonymous evaluation scripts');
  }

  const schedules = await ExamSchedule.find({ collegeId, examSessionId: sessionOid, status: { $ne: 'cancelled' } })
    .select('_id courseId semesterId')
    .lean();
  const schedByCourse = new Map<string, string>();
  for (const s of schedules) {
    schedByCourse.set(String(s.courseId), String(s._id));
  }

  const attendances = await ExamAttendance.find({ collegeId, examSessionId: sessionOid }).lean();
  const attMap = new Map<string, string>();
  for (const att of attendances) {
    for (const rec of att.records ?? []) {
      attMap.set(`${String(att.courseId)}:${String(rec.studentId)}`, rec.status);
    }
  }

  const booklets = await ExamBooklet.find({ collegeId, examSessionId: sessionOid }).lean();
  const bookletMap = new Map<string, { bookletId: Types.ObjectId; seriesPrefix: string; serialNumber: number }>();
  for (const blk of booklets) {
    const courseKey = schedules.find((s) => String(s._id) === String(blk.examScheduleId))?.courseId;
    if (!courseKey) continue;
    for (const iss of blk.issuances ?? []) {
      if (iss.studentId && ['issued', 'returned', 'damaged'].includes(iss.status)) {
        bookletMap.set(`${String(courseKey)}:${String(iss.studentId)}`, {
          bookletId: blk._id as Types.ObjectId,
          seriesPrefix: blk.seriesPrefix,
          serialNumber: iss.serialNumber,
        });
      }
    }
  }

  let createdCount = 0;
  let existingCount = 0;
  for (const reg of regs) {
    const key = `${String(reg.courseId)}:${String(reg.studentId)}`;
    const att = attMap.get(key);
    const attendanceStatus: 'present' | 'absent' | 'malpractice' | 'withheld' | 'unknown' =
      att === 'absent'
        ? 'absent'
        : att === 'malpractice'
          ? 'malpractice'
          : att === 'withheld'
            ? 'withheld'
            : att === 'present' || att === 'excused'
              ? 'present'
              : 'unknown';
    const blkInfo = bookletMap.get(key);
    const examScheduleId = schedByCourse.get(String(reg.courseId));

    const existing = await ExamScript.findOne({
      collegeId,
      examSessionId: sessionOid,
      studentId: reg.studentId,
      courseId: reg.courseId,
    }).lean();

    if (existing) {
      existingCount++;
      await ExamScript.updateOne(
        { _id: existing._id, collegeId },
        {
          $set: {
            attendanceStatus,
            ...(blkInfo ? { bookletId: blkInfo.bookletId, bookletSeriesPrefix: blkInfo.seriesPrefix, bookletSerialNumber: blkInfo.serialNumber } : {}),
            ...(examScheduleId ? { examScheduleId: new Types.ObjectId(examScheduleId) } : {}),
          },
        },
      );
      continue;
    }

    let inserted = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      const dummyCode = generateDummyCode(pinned.session.code);
      try {
        await ExamScript.create({
          collegeId,
          examSessionId: sessionOid,
          semesterId: reg.semesterId,
          courseId: reg.courseId,
          examScheduleId: examScheduleId ? new Types.ObjectId(examScheduleId) : undefined,
          studentId: reg.studentId,
          examRegistrationId: reg._id,
          bookletId: blkInfo?.bookletId,
          bookletSeriesPrefix: blkInfo?.seriesPrefix,
          bookletSerialNumber: blkInfo?.serialNumber,
          dummyCode,
          barcode: `BC-${dummyCode}`,
          attendanceStatus,
          evaluationStatus: 'unassigned',
        });
        createdCount++;
        inserted = true;
        break;
      } catch (err: any) {
        if (err?.code === 11000) {
          const isDummyClash =
            Boolean(err?.keyPattern?.dummyCode || err?.keyPattern?.barcode) ||
            /dummyCode|barcode|uniq_script_dummy/i.test(String(err?.message || ''));
          if (isDummyClash && attempt < 4) {
            continue;
          }
          if (!isDummyClash) {
            existingCount++;
            inserted = true;
            break;
          }
        }
        throw err;
      }
    }
    if (!inserted) {
      throw new AppError(409, 'Unable to allocate unique anonymous dummy code after retries');
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamScript',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Anonymous Scripts`,
    action: 'create',
    changes: [{ field: 'createdCount', displayName: 'Scripts Generated', oldValue: existingCount, newValue: createdCount }],
    performedBy: actor.userName,
  });

  return { createdCount, existingCount, totalScripts: createdCount + existingCount };
}

export async function listExamScripts(
  collegeId: string,
  filters: { examSessionId?: string; courseId?: string; evaluationStatus?: string; assignedEvaluatorId?: string },
): Promise<{ items: Array<Record<string, any>> }> {
  const query: Record<string, unknown> = { collegeId };
  if (filters.examSessionId) query.examSessionId = toOid(filters.examSessionId, 'examSessionId');
  if (filters.courseId) query.courseId = toOid(filters.courseId, 'courseId');
  if (filters.evaluationStatus) query.evaluationStatus = filters.evaluationStatus;
  if (filters.assignedEvaluatorId) query.assignedEvaluatorId = toOid(filters.assignedEvaluatorId, 'assignedEvaluatorId');

  const items = await ExamScript.find(query)
    .populate({ path: 'studentId', select: 'rollNumber personId', populate: { path: 'personId', select: 'name' } })
    .populate('courseId', 'code name credits type')
    .populate('assignedEvaluatorId', 'name kind honorariumPerScript')
    .sort({ dummyCode: 1 })
    .limit(500)
    .lean();

  const sessionIds = Array.from(new Set(items.map((s) => String(s.examSessionId))));
  const marks = sessionIds.length
    ? await ExternalMark.find({ collegeId, examSessionId: { $in: sessionIds } }).lean()
    : [];
  const markByScript = new Map<string, any>();
  for (const m of marks) {
    if (m.examScriptId) markByScript.set(String(m.examScriptId), m);
    markByScript.set(`${String(m.examSessionId)}:${String(m.studentId)}:${String(m.courseId)}`, m);
  }

  const enriched = items.map((s) => {
    const stu = s.studentId as any;
    const m = markByScript.get(String(s._id)) ?? markByScript.get(`${String(s.examSessionId)}:${String(stu?._id ?? s.studentId)}:${String((s.courseId as any)?._id ?? s.courseId)}`);
    return {
      ...s,
      mark: m ?? null,
    };
  });

  return { items: enriched };
}

export async function listEvaluatorAllocations(
  collegeId: string,
  filters: { examSessionId?: string; courseId?: string; evaluatorId?: string },
) {
  const query: Record<string, unknown> = { collegeId };
  if (filters.examSessionId) query.examSessionId = toOid(filters.examSessionId, 'examSessionId');
  if (filters.courseId) query.courseId = toOid(filters.courseId, 'courseId');
  if (filters.evaluatorId) query.evaluatorId = toOid(filters.evaluatorId, 'evaluatorId');

  const items = await EvaluatorAllocation.find(query)
    .populate('examSessionId', 'code name examType')
    .populate('courseId', 'code name credits type')
    .populate('evaluatorId', 'name kind email designation externalInstitution honorariumPerScript status')
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();

  return { items };
}

export async function allocateEvaluatorBundle(
  collegeId: string,
  input: {
    examSessionId: string;
    courseId: string;
    evaluatorId: string;
    bundleCode?: string;
    maxScripts?: number;
    workloadCap?: number;
    dueDate?: string;
    overrideConflict?: boolean;
    overrideReason?: string;
    notes?: string;
  },
  actor: EvalActor,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');
  const evaluatorOid = toOid(input.evaluatorId, 'evaluatorId');

  const [pinned, course, evaluator] = await Promise.all([
    loadPinnedSessionPolicy(collegeId, input.examSessionId),
    Course.findOne({ _id: courseOid, collegeId }).lean(),
    Evaluator.findOne({ _id: evaluatorOid, collegeId }).lean(),
  ]);
  if (!course) throw new AppError(404, 'Course not found');
  if (!evaluator) throw new AppError(404, 'Evaluator not found');
  if (evaluator.status !== 'active') {
    throw new AppError(409, `Evaluator "${evaluator.name}" is ${evaluator.status} and cannot be allocated scripts`);
  }

  // Conflict detection (subjectsApproved, course teacher, QP setter)
  const conflicts: string[] = [];
  if ((evaluator.subjectsApproved ?? []).length > 0 && !evaluator.subjectsApproved.includes(course.code)) {
    conflicts.push(`Evaluator is not approved for course ${course.code}`);
  }
  let facIds: Types.ObjectId[] = [];
  let userIds: Types.ObjectId[] = [];
  if (evaluator.personId) {
    const { Faculty } = await import('../../models/people/Faculty');
    [facIds, userIds] = await Promise.all([
      Faculty.find({ collegeId, personId: evaluator.personId }).distinct('_id'),
      User.find({ collegeId, personId: evaluator.personId }).distinct('_id'),
    ]);
    if (facIds.length > 0) {
      const teachingSameCourse = await CourseOffering.exists({
        collegeId,
        courseId: courseOid,
        status: { $ne: 'cancelled' },
        ...(pinned.session.semesterIds?.length ? { semesterId: { $in: pinned.session.semesterIds } } : {}),
        $or: [{ facultyId: { $in: facIds } }, { coFacultyIds: { $in: facIds } }],
      });
      if (teachingSameCourse) {
        conflicts.push('Evaluator is the assigned course instructor for this offering (conflict of interest)');
      }
    }
  }
  const isSetter = await QuestionPaper.exists({
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    $or: [
      { setterEvaluatorId: evaluatorOid },
      ...(facIds.length > 0 ? [{ setterFacultyId: { $in: facIds } }] : []),
      ...(userIds.length > 0 ? [{ setterUserId: { $in: userIds } }] : []),
    ],
  });
  if (isSetter) {
    conflicts.push('Evaluator is also the question paper setter for this course');
  }

  if (conflicts.length > 0 && !input.overrideConflict) {
    throw new AppError(409, `Evaluator conflict detected: ${conflicts.join('; ')}`);
  }
  if (conflicts.length > 0 && (!input.overrideReason || input.overrideReason.trim().length < 5)) {
    throw new AppError(400, 'overrideReason (>= 5 chars) is required when overriding an evaluator conflict');
  }

  const workloadCap = Math.max(1, Number(input.workloadCap ?? 200));
  const currentAssigned = await EvaluatorAllocation.aggregate([
    { $match: { collegeId: new Types.ObjectId(collegeId), examSessionId: sessionOid, evaluatorId: evaluatorOid, status: { $ne: 'revoked' } } },
    { $group: { _id: null, total: { $sum: '$assignedCount' } } },
  ]);
  const existingWorkload = Number(currentAssigned[0]?.total ?? 0);
  const remainingCap = workloadCap - existingWorkload;
  if (remainingCap <= 0) {
    throw new AppError(409, `Evaluator workload cap reached (${existingWorkload}/${workloadCap} scripts)`);
  }

  const takeLimit = Math.min(remainingCap, Math.max(1, Number(input.maxScripts ?? remainingCap)));
  const unassignedScripts = await ExamScript.find({
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    assignedEvaluatorId: { $exists: false },
  })
    .sort({ dummyCode: 1 })
    .limit(takeLimit)
    .lean();

  if (unassignedScripts.length === 0) {
    throw new AppError(409, 'No unassigned scripts available for this course in the session');
  }

  const bundleCode = (
    input.bundleCode ||
    `BND-${course.code.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
  ).trim().toUpperCase();

  const semesterId = (unassignedScripts[0]!.semesterId ?? pinned.session.semesterIds?.[0]) as Types.ObjectId;
  const candidateIds = unassignedScripts.map((s) => s._id);

  let alloc;
  try {
    alloc = await EvaluatorAllocation.create({
      collegeId,
      examSessionId: sessionOid,
      semesterId,
      courseId: courseOid,
      evaluatorId: evaluatorOid,
      bundleCode,
      scriptIds: candidateIds,
      assignedCount: candidateIds.length,
      completedCount: 0,
      workloadCap,
      honorariumPerScriptSnapshot: Number(evaluator.honorariumPerScript ?? 0),
      estimatedHonorarium: 0,
      conflictOverridden: conflicts.length > 0,
      conflictOverrideReason: conflicts.length > 0 ? `${conflicts.join('; ')} — Override: ${input.overrideReason?.trim()}` : undefined,
      status: 'assigned',
      assignedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      assignedByName: actor.userName,
      dueDate: input.dueDate ? new Date(input.dueDate) : undefined,
      notes: input.notes?.trim(),
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, `Bundle code ${bundleCode} already exists in this exam session`);
    }
    throw err;
  }

  const claimRes = await ExamScript.updateMany(
    { _id: { $in: candidateIds }, collegeId, assignedEvaluatorId: { $exists: false } },
    {
      $set: {
        assignedEvaluatorId: evaluatorOid,
        evaluatorAllocationId: alloc._id,
        bundleCode,
        evaluationStatus: 'assigned',
        assignedAt: new Date(),
      },
    },
  );

  if (claimRes.modifiedCount === 0) {
    await EvaluatorAllocation.deleteOne({ _id: alloc._id, collegeId });
    throw new AppError(409, 'Candidate scripts were claimed concurrently; retry allocation');
  }

  if (claimRes.modifiedCount < candidateIds.length) {
    const claimedScripts = await ExamScript.find({ collegeId, evaluatorAllocationId: alloc._id }).select('_id').lean();
    await EvaluatorAllocation.updateOne(
      { _id: alloc._id, collegeId },
      { $set: { scriptIds: claimedScripts.map((s) => s._id), assignedCount: claimedScripts.length } },
    );
  }

  // Post-claim workload cap verification to prevent concurrent over-allocation
  const postAssigned = await EvaluatorAllocation.aggregate([
    { $match: { collegeId: new Types.ObjectId(collegeId), examSessionId: sessionOid, evaluatorId: evaluatorOid, status: { $ne: 'revoked' } } },
    { $group: { _id: null, total: { $sum: '$assignedCount' } } },
  ]);
  const totalAssigned = Number(postAssigned[0]?.total ?? 0);
  if (totalAssigned > workloadCap) {
    await ExamScript.updateMany(
      { collegeId, evaluatorAllocationId: alloc._id },
      {
        $unset: { assignedEvaluatorId: 1, evaluatorAllocationId: 1, bundleCode: 1, assignedAt: 1 },
        $set: { evaluationStatus: 'unassigned' },
      },
    );
    await EvaluatorAllocation.deleteOne({ _id: alloc._id, collegeId });
    throw new AppError(409, `Concurrent allocation exceeded evaluator workload cap (${totalAssigned}/${workloadCap} scripts)`);
  }

  await createAuditLog({
    collegeId,
    entityType: 'EvaluatorAllocation',
    entityId: String(alloc._id),
    entityName: `${bundleCode} (${course.code})`,
    action: 'create',
    changes: [
      { field: 'evaluatorId', displayName: 'Evaluator', oldValue: null, newValue: evaluator.name },
      { field: 'assignedCount', displayName: 'Scripts Assigned', oldValue: 0, newValue: claimRes.modifiedCount },
    ],
    performedBy: actor.userName,
  });

  return EvaluatorAllocation.findOne({ _id: alloc._id, collegeId })
    .populate('courseId', 'code name')
    .populate('evaluatorId', 'name kind honorariumPerScript')
    .lean();
}

export async function listMyEvaluatorAllocations(collegeId: string, actor: EvalActor) {
  const evaluator = await resolveActorEvaluator(collegeId, actor);
  if (!evaluator) return { evaluator: null, items: [] };

  const items = await EvaluatorAllocation.find({
    collegeId,
    evaluatorId: evaluator._id,
    status: { $ne: 'revoked' },
  })
    .populate('examSessionId', 'code name examType')
    .populate('courseId', 'code name credits type')
    .sort({ createdAt: -1 })
    .lean();

  return { evaluator, items };
}

/**
 * Strictly masked projection for assigned evaluators: NEVER includes studentId, rollNumber,
 * studentName, or examRegistrationId.
 */
export async function listMyMaskedScripts(
  collegeId: string,
  actor: EvalActor,
  filters: { examSessionId?: string; courseId?: string; bundleCode?: string },
) {
  const evaluator = await resolveActorEvaluator(collegeId, actor);
  if (!evaluator) return { evaluator: null, items: [] };

  const query: Record<string, unknown> = { collegeId, assignedEvaluatorId: evaluator._id };
  if (filters.examSessionId) query.examSessionId = toOid(filters.examSessionId, 'examSessionId');
  if (filters.courseId) query.courseId = toOid(filters.courseId, 'courseId');
  if (filters.bundleCode) query.bundleCode = filters.bundleCode.trim().toUpperCase();

  const scripts = await ExamScript.find(query)
    .select('_id examSessionId courseId semesterId dummyCode barcode bundleCode attendanceStatus evaluationStatus evaluatorAllocationId')
    .populate('courseId', 'code name type credits')
    .populate('examSessionId', 'code name examType')
    .sort({ bundleCode: 1, dummyCode: 1 })
    .limit(500)
    .lean();

  const scriptIds = scripts.map((s) => s._id);
  const marks = scriptIds.length
    ? await ExternalMark.find({ collegeId, examScriptId: { $in: scriptIds } })
        .select('_id examScriptId maxMarks marksObtained rawMarks markStatus verificationStatus locked result remarks')
        .lean()
    : [];
  const markByScript = new Map(marks.map((m) => [String(m.examScriptId), m]));

  // Resolve maxMarks per session via pinned policy
  const sessionPolicyCache = new Map<string, any>();
  const items = [];
  for (const s of scripts) {
    const sessObj = s.examSessionId as any;
    const sessId = String(sessObj?._id ?? s.examSessionId);
    if (!sessionPolicyCache.has(sessId)) {
      const pinned = await loadPinnedSessionPolicy(collegeId, sessId).catch(() => null);
      sessionPolicyCache.set(sessId, pinned);
    }
    const pinned = sessionPolicyCache.get(sessId);
    const courseObj = s.courseId as any;
    const maxMarks = pinned
      ? resolveAuthoritativeExternalMax(courseObj ?? {}, pinned.version)
      : 70;
    const mark = markByScript.get(String(s._id)) ?? null;
    items.push({
      _id: s._id,
      examSession: sessObj,
      course: courseObj,
      dummyCode: s.dummyCode,
      barcode: s.barcode,
      bundleCode: s.bundleCode,
      attendanceStatus: s.attendanceStatus,
      evaluationStatus: s.evaluationStatus,
      maxMarks,
      mark: mark
        ? {
            _id: mark._id,
            marksObtained: mark.marksObtained,
            rawMarks: mark.rawMarks,
            maxMarks: mark.maxMarks,
            markStatus: mark.markStatus,
            verificationStatus: mark.verificationStatus,
            locked: mark.locked,
            remarks: mark.remarks,
          }
        : null,
    });
  }

  return { evaluator, items };
}

export async function enterMarksBatch(
  collegeId: string,
  input: {
    examSessionId: string;
    courseId: string;
    rows: Array<{
      scriptId?: string;
      dummyCode?: string;
      studentId?: string;
      markStatus: ExternalMarkStatus;
      marksObtained?: number;
      remarks?: string;
    }>;
  },
  actor: EvalActor,
  isConfidentialBranch: boolean,
  entrySource: 'manual' | 'evaluator' | 'spreadsheet_import' = isConfidentialBranch ? 'manual' : 'evaluator',
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');
  const [pinned, course] = await Promise.all([
    loadPinnedSessionPolicy(collegeId, input.examSessionId),
    Course.findOne({ _id: courseOid, collegeId }).lean(),
  ]);
  if (!course) throw new AppError(404, 'Course not found');

  const actorEvaluator = !isConfidentialBranch ? await resolveActorEvaluator(collegeId, actor) : null;
  if (!isConfidentialBranch && !actorEvaluator) {
    throw new AppError(403, 'Only confidential Exam Branch or an assigned evaluator can enter external marks');
  }

  const authoritativeMax = resolveAuthoritativeExternalMax(course, pinned.version);
  const externalMinPct = Number(pinned.version.externalMinPercent ?? 35);
  const examType = ['supplementary', 'improvement'].includes(pinned.session.examType)
    ? pinned.session.examType
    : 'regular';

  let enteredCount = 0;
  const skippedLocked: string[] = [];
  const results: Array<{ markId: string; dummyCode?: string; studentId?: string; markStatus: string; marksObtained: number; result: string }> = [];
  const affectedAllocationIds: unknown[] = [];

  interface PreparedMarkRow {
    row: (typeof input.rows)[number];
    script: any;
    studentId: Types.ObjectId;
    semesterId: Types.ObjectId;
    numericMarks: number;
    resStatus: string;
    verificationStatus: 'draft' | 'submitted';
    anomalyFlags: string[];
  }
  const prepared: PreparedMarkRow[] = [];

  // Pass 1: validate every row upfront before mutating any mark or script
  for (const row of input.rows) {
    let script: any = null;
    let studentId: Types.ObjectId | undefined;
    let semesterId: Types.ObjectId | undefined;

    if (row.scriptId) {
      script = await ExamScript.findOne({ _id: toOid(row.scriptId, 'scriptId'), collegeId, examSessionId: sessionOid, courseId: courseOid }).lean();
      if (!script) throw new AppError(404, `Script ${row.scriptId} not found in this session & course`);
    } else if (row.dummyCode) {
      script = await ExamScript.findOne({
        collegeId,
        examSessionId: sessionOid,
        courseId: courseOid,
        dummyCode: row.dummyCode.trim().toUpperCase(),
      }).lean();
      if (!script) throw new AppError(404, `Script dummyCode "${row.dummyCode}" not found in this session & course`);
    } else if (row.studentId) {
      if (!isConfidentialBranch) {
        throw new AppError(403, 'Evaluators must enter marks by assigned anonymous script dummyCode, never by studentId');
      }
      studentId = toOid(row.studentId, 'studentId');
      const reg = await ExamRegistration.findOne({
        collegeId,
        examSessionId: sessionOid,
        courseId: courseOid,
        studentId,
        status: { $nin: ['rejected', 'cancelled'] },
      }).lean();
      if (!reg) throw new AppError(400, `Student ${row.studentId} is not registered for this course in the session`);
      semesterId = reg.semesterId as unknown as Types.ObjectId;
      script = await ExamScript.findOne({ collegeId, examSessionId: sessionOid, courseId: courseOid, studentId }).lean();
    } else {
      throw new AppError(400, 'Each mark row requires scriptId, dummyCode, or studentId');
    }

    if (script) {
      if (!isConfidentialBranch && String(script.assignedEvaluatorId) !== String(actorEvaluator!._id)) {
        throw new AppError(403, `Access denied: script ${script.dummyCode} is not assigned to you`);
      }
      studentId = script.studentId;
      semesterId = script.semesterId;
    }

    if (!studentId || !semesterId) {
      throw new AppError(400, 'Unable to resolve student and semester for mark row');
    }

    const existing = await ExternalMark.findOne({
      collegeId,
      examSessionId: sessionOid,
      studentId,
      courseId: courseOid,
    }).lean();

    if (existing?.locked || (!isConfidentialBranch && ['verified', 'moderated', 'locked'].includes(existing?.verificationStatus ?? ''))) {
      skippedLocked.push(script?.dummyCode ?? String(studentId));
      continue;
    }

    if (examType === 'regular') {
      await assertResultNotLocked(collegeId, studentId, semesterId);
    }

    let numericMarks = 0;
    if (row.markStatus === 'present') {
      if (row.marksObtained === undefined || Number.isNaN(Number(row.marksObtained))) {
        throw new AppError(400, `Numeric marksObtained required for present mark status (${script?.dummyCode ?? studentId})`);
      }
      numericMarks = Number(row.marksObtained);
      if (numericMarks < 0 || numericMarks > authoritativeMax) {
        throw new AppError(400, `Marks ${numericMarks} must be between 0 and ${authoritativeMax} (${script?.dummyCode ?? studentId})`);
      }
    }

    const resStatus = computeExternalMarkResult(numericMarks, authoritativeMax, row.markStatus, externalMinPct);
    const verificationStatus: 'draft' | 'submitted' = row.markStatus === 'not_entered' ? 'draft' : 'submitted';
    const anomalyFlags: string[] = [];
    if (row.markStatus === 'present' && numericMarks === 0) anomalyFlags.push('zero_marks');

    prepared.push({ row, script, studentId, semesterId, numericMarks, resStatus, verificationStatus, anomalyFlags });
  }

  // Pass 2: persist with CAS lock & verification-state fence
  for (const item of prepared) {
    const { row, script, studentId, semesterId, numericMarks, resStatus, verificationStatus, anomalyFlags } = item;
    if (script?.evaluatorAllocationId) affectedAllocationIds.push(script.evaluatorAllocationId);

    const casFilter: Record<string, unknown> = {
      collegeId,
      examSessionId: sessionOid,
      studentId,
      courseId: courseOid,
      locked: { $ne: true },
      ...(!isConfidentialBranch ? { verificationStatus: { $nin: ['verified', 'moderated', 'locked'] } } : {}),
    };

    const unsetFields: Record<string, 1> = {
      moderatedMarks: 1,
      graceMarks: 1,
      moderationReason: 1,
      verifiedBy: 1,
      verifiedAt: 1,
      validatedBy: 1,
      validatedAt: 1,
    };
    if (row.markStatus !== 'present') unsetFields.rawMarks = 1;

    let saved;
    try {
      saved = await ExternalMark.findOneAndUpdate(
        casFilter,
        {
          $set: {
            collegeId,
            examSessionId: sessionOid,
            semesterId,
            courseId: courseOid,
            studentId,
            examType,
            maxMarks: authoritativeMax,
            marksObtained: numericMarks,
            ...(row.markStatus === 'present' ? { rawMarks: numericMarks } : {}),
            markStatus: row.markStatus,
            result: resStatus,
            enteredBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            verificationStatus,
            locked: false,
            anomalyFlags,
            entrySource,
            ...(row.remarks !== undefined ? { remarks: row.remarks.trim() } : {}),
            ...(script ? { examScriptId: script._id, dummyCode: script.dummyCode, evaluatorId: script.assignedEvaluatorId ?? actorEvaluator?._id } : {}),
          },
          $unset: unsetFields,
        },
        { upsert: true, new: true },
      );
    } catch (err: any) {
      if (err?.code === 11000) {
        skippedLocked.push(script?.dummyCode ?? String(studentId));
        continue;
      }
      throw err;
    }

    if (script) {
      await ExamScript.updateOne(
        { _id: script._id, collegeId },
        {
          $set: {
            evaluationStatus: row.markStatus === 'not_entered' ? (script.assignedEvaluatorId ? 'assigned' : 'unassigned') : 'marks_entered',
          },
        },
      );
    }

    if (examType === 'regular') {
      await reopenBoardReviewResults(collegeId, [{ studentId, semesterId }], actor.userName, 'external marks updated (Phase 4)');
    }

    enteredCount++;
    results.push({
      markId: String(saved._id),
      dummyCode: script?.dummyCode,
      studentId: isConfidentialBranch ? String(studentId) : undefined,
      markStatus: row.markStatus,
      marksObtained: numericMarks,
      result: resStatus,
    });
  }

  if (affectedAllocationIds.length > 0) {
    await syncAllocationProgress(collegeId, affectedAllocationIds);
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: String(courseOid),
    entityName: `${pinned.session.code} - ${course.code}`,
    action: 'update',
    changes: [{ field: 'enteredCount', displayName: 'Marks Entered', oldValue: 0, newValue: enteredCount }],
    performedBy: actor.userName,
  });

  return { enteredCount, skippedLocked, maxMarks: authoritativeMax, results };
}

export async function previewMarksSpreadsheet(
  collegeId: string,
  file: { buffer: Buffer; originalname: string; mimetype: string },
  input: { examSessionId: string; courseId: string },
  actor: EvalActor,
  isConfidentialBranch: boolean,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');
  const [pinned, course] = await Promise.all([
    loadPinnedSessionPolicy(collegeId, input.examSessionId),
    Course.findOne({ _id: courseOid, collegeId }).lean(),
  ]);
  if (!course) throw new AppError(404, 'Course not found');

  const actorEvaluator = !isConfidentialBranch ? await resolveActorEvaluator(collegeId, actor) : null;
  if (!isConfidentialBranch && !actorEvaluator) {
    throw new AppError(403, 'Only confidential Exam Branch or an assigned evaluator can import marks');
  }

  const maxMarks = resolveAuthoritativeExternalMax(course, pinned.version);
  const parsed = parseMarksSpreadsheet(file.buffer, file.originalname, file.mimetype);

  const scripts = await ExamScript.find({ collegeId, examSessionId: sessionOid, courseId: courseOid }).lean();
  const scriptByDummy = new Map(scripts.map((s) => [s.dummyCode.toUpperCase(), s]));

  const regs = isConfidentialBranch
    ? await ExamRegistration.find({ collegeId, examSessionId: sessionOid, courseId: courseOid, status: { $nin: ['rejected', 'cancelled'] } }).lean()
    : [];
  const stuIds = regs.map((r) => r.studentId);
  const stuDocs = stuIds.length
    ? await Student.find({ collegeId, _id: { $in: stuIds } }).select('_id rollNumber').lean()
    : [];
  const stuByRoll = new Map(stuDocs.map((s) => [String(s.rollNumber).toUpperCase(), String(s._id)]));

  const seenKeys = new Set<string>();
  const validRows: Array<{
    rowNumber: number;
    scriptId?: string;
    dummyCode?: string;
    studentId?: string;
    markStatus: ExternalMarkStatus;
    marksObtained?: number;
    remarks?: string;
  }> = [];
  const errors: Array<{ rowNumber: number; key: string; error: string }> = [];

  for (const r of parsed) {
    const dummy = (r.raw.dummycode || r.raw.scriptcode || r.raw.barcode || '').replace(/^BC-/i, '').toUpperCase();
    const roll = (r.raw.rollnumber || r.raw.rollno || r.raw.hallticket || '').toUpperCase();
    const statusRaw = (r.raw.markstatus || r.raw.status || 'present').toLowerCase();
    const marksRaw = r.raw.marks ?? r.raw.marksobtained ?? r.raw.score ?? '';
    const remarks = r.raw.remarks || r.raw.note || '';

    const keyLabel = dummy || roll || `row-${r.rowNumber}`;
    if (!dummy && !roll) {
      errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: 'Missing dummyCode or rollNumber' });
      continue;
    }
    if (seenKeys.has(keyLabel)) {
      errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: 'Duplicate identifier in uploaded file' });
      continue;
    }
    seenKeys.add(keyLabel);

    let scriptId: string | undefined;
    let studentId: string | undefined;

    if (dummy) {
      const sc = scriptByDummy.get(dummy);
      if (!sc) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: `Unknown script dummyCode "${dummy}"` });
        continue;
      }
      if (!isConfidentialBranch && String(sc.assignedEvaluatorId) !== String(actorEvaluator!._id)) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: `Script "${dummy}" is not assigned to you` });
        continue;
      }
      scriptId = String(sc._id);
      studentId = String(sc.studentId);
    } else {
      if (!isConfidentialBranch) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: 'Evaluators must import by dummyCode, not rollNumber' });
        continue;
      }
      const resolvedStu = stuByRoll.get(roll);
      if (!resolvedStu) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: `Roll number "${roll}" is not registered in this course/session` });
        continue;
      }
      studentId = resolvedStu;
    }

    const markStatus: ExternalMarkStatus = ['present', 'absent', 'withheld', 'malpractice', 'not_entered'].includes(statusRaw)
      ? (statusRaw as ExternalMarkStatus)
      : 'present';

    if (markStatus === 'present') {
      if (marksRaw === '') {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: 'Missing marks for present status (use 0 for zero score or not_entered for blank)' });
        continue;
      }
      const num = Number(marksRaw);
      if (!Number.isFinite(num) || num < 0 || num > maxMarks) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: `Marks "${marksRaw}" out of allowed range 0..${maxMarks}` });
        continue;
      }
      validRows.push({
        rowNumber: r.rowNumber,
        scriptId,
        dummyCode: dummy || undefined,
        studentId: isConfidentialBranch ? studentId : undefined,
        markStatus,
        marksObtained: num,
        remarks: remarks || undefined,
      });
    } else {
      if (marksRaw !== '' && Number(marksRaw) > 0) {
        errors.push({ rowNumber: r.rowNumber, key: keyLabel, error: `Non-present status "${markStatus}" cannot carry positive marks` });
        continue;
      }
      validRows.push({
        rowNumber: r.rowNumber,
        scriptId,
        dummyCode: dummy || undefined,
        studentId: isConfidentialBranch ? studentId : undefined,
        markStatus,
        marksObtained: 0,
        remarks: remarks || undefined,
      });
    }
  }

  return {
    fileName: file.originalname,
    totalRows: parsed.length,
    validCount: validRows.length,
    errorCount: errors.length,
    maxMarks,
    validRows,
    errors,
  };
}

export async function commitMarksSpreadsheet(
  collegeId: string,
  file: { buffer: Buffer; originalname: string; mimetype: string },
  input: { examSessionId: string; courseId: string },
  actor: EvalActor,
  isConfidentialBranch: boolean,
) {
  const preview = await previewMarksSpreadsheet(collegeId, file, input, actor, isConfidentialBranch);
  if (preview.errorCount > 0) {
    throw new AppError(
      400,
      `Spreadsheet has ${preview.errorCount} validation error(s). Resolve errors before committing (first error row ${preview.errors[0]?.rowNumber}: ${preview.errors[0]?.error})`,
    );
  }
  if (preview.validRows.length === 0) {
    throw new AppError(400, 'Spreadsheet contains no valid rows to commit');
  }
  const res = await enterMarksBatch(
    collegeId,
    {
      examSessionId: input.examSessionId,
      courseId: input.courseId,
      rows: preview.validRows.map((r) => ({
        scriptId: r.scriptId,
        dummyCode: r.dummyCode,
        studentId: r.studentId,
        markStatus: r.markStatus,
        marksObtained: r.marksObtained,
        remarks: r.remarks,
      })),
    },
    actor,
    isConfidentialBranch,
    'spreadsheet_import',
  );
  return { ...res, fileName: preview.fileName };
}

export async function verifyMarksBatch(
  collegeId: string,
  input: { examSessionId: string; courseId: string; markIds?: string[] },
  actor: EvalActor,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');
  const query: Record<string, unknown> = {
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    verificationStatus: { $in: ['submitted', 'draft'] },
    locked: { $ne: true },
  };
  if (input.markIds?.length) {
    query._id = { $in: input.markIds.map((id) => toOid(id, 'markId')) };
  }

  const rows = await ExternalMark.find(query);
  if (rows.length === 0) {
    throw new AppError(409, 'No unverified submitted marks found for verification');
  }

  // Strictly enforce maker-checker separation before modifying any record
  for (const row of rows) {
    if (actor.userId && row.enteredBy && String(row.enteredBy) === String(actor.userId)) {
      throw new AppError(403, 'Maker-checker violation: mark entrant cannot self-verify their own entered marks');
    }
    if (row.markStatus === 'not_entered') {
      throw new AppError(409, 'Cannot verify marks that are still in not_entered state');
    }
  }

  const now = new Date();
  const markIds = rows.map((r) => r._id);
  const res = await ExternalMark.updateMany(
    {
      _id: { $in: markIds },
      collegeId,
      locked: { $ne: true },
      verificationStatus: { $in: ['submitted', 'draft'] },
      markStatus: { $ne: 'not_entered' },
      ...(actor.userId ? { enteredBy: { $ne: new Types.ObjectId(actor.userId) } } : {}),
    },
    {
      $set: {
        verificationStatus: 'verified',
        verifiedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        verifiedAt: now,
        validatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        validatedAt: now,
      },
    },
  );

  const verifiedScriptIds = await ExternalMark.find({
    _id: { $in: markIds },
    collegeId,
    verificationStatus: 'verified',
    verifiedAt: now,
  }).distinct('examScriptId');
  const scriptIds = verifiedScriptIds.filter(Boolean);
  if (scriptIds.length > 0) {
    await ExamScript.updateMany(
      { _id: { $in: scriptIds }, collegeId, evaluationStatus: { $in: ['marks_entered', 'assigned'] } },
      { $set: { evaluationStatus: 'verified' } },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: String(courseOid),
    entityName: `Verify Marks Session ${input.examSessionId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'verificationStatus', displayName: 'Verified Count', oldValue: 'submitted', newValue: res.modifiedCount }],
    performedBy: actor.userName,
  });

  return { verifiedCount: res.modifiedCount };
}

export async function moderateMarksBatch(
  collegeId: string,
  input: {
    examSessionId: string;
    courseId: string;
    markIds?: string[];
    graceDelta?: number;
    setModeratedMarks?: number;
    reason: string;
  },
  actor: EvalActor,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);

  if (
    (input.graceDelta !== undefined || input.setModeratedMarks !== undefined) &&
    !pinned.version.graceMarksEnabled &&
    !pinned.version.moderationEnabled
  ) {
    throw new AppError(409, 'Pinned policy does not enable moderation or grace marks');
  }
  if (input.setModeratedMarks !== undefined && !pinned.version.moderationEnabled) {
    throw new AppError(409, 'Pinned policy does not enable direct moderated marks override');
  }
  const maxGrace = Number(pinned.version.maxGraceMarks ?? 10);
  if (input.graceDelta !== undefined && pinned.version.graceMarksEnabled && Math.abs(input.graceDelta) > maxGrace) {
    throw new AppError(400, `Grace marks delta exceeds policy maxGraceMarks (${maxGrace})`);
  }

  const query: Record<string, unknown> = {
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    locked: { $ne: true },
  };
  if (input.markIds?.length) {
    query._id = { $in: input.markIds.map((id) => toOid(id, 'markId')) };
  }

  const rows = await ExternalMark.find(query);
  if (rows.length === 0) throw new AppError(404, 'No eligible unlocked marks found for moderation');

  const unverifiedRows = rows.filter((r) => ['draft', 'submitted'].includes(r.verificationStatus ?? 'submitted'));
  if (unverifiedRows.length > 0) {
    throw new AppError(409, `${unverifiedRows.length} mark record(s) have not passed maker-checker verification yet`);
  }

  const externalMinPct = Number(pinned.version.externalMinPercent ?? 35);
  const maxPct = Number(pinned.version.maxModerationPercent ?? 100);
  const enforceModPct = input.setModeratedMarks !== undefined || !pinned.version.graceMarksEnabled;
  let moderatedCount = 0;
  let skippedCount = 0;
  const now = new Date();

  interface PreparedMod {
    row: (typeof rows)[number];
    baseRaw: number;
    nextMarks: number;
    delta: number;
    resStatus: 'pass' | 'fail';
  }
  const preparedMods: PreparedMod[] = [];

  // Pass 1: validate all target marks & policy bounds upfront before mutating any DB record
  for (const row of rows) {
    if (row.markStatus && row.markStatus !== 'present') {
      skippedCount++;
      continue;
    }
    if ((row.examType ?? 'regular') === 'regular') {
      await assertResultNotLocked(collegeId, row.studentId, row.semesterId);
    }
    const baseRaw = row.rawMarks ?? row.marksObtained;
    const nextMarks =
      input.setModeratedMarks !== undefined
        ? Math.min(row.maxMarks, Math.max(0, Number(input.setModeratedMarks)))
        : Math.min(row.maxMarks, Math.max(0, baseRaw + Number(input.graceDelta ?? 0)));
    const delta = Number((nextMarks - baseRaw).toFixed(2));
    if (enforceModPct && row.maxMarks > 0 && (Math.abs(delta) / row.maxMarks) * 100 > maxPct) {
      throw new AppError(400, `Moderation delta exceeds policy maxModerationPercent (${maxPct}%)`);
    }
    const resStatus = computeExternalMarkResult(nextMarks, row.maxMarks, 'present', externalMinPct) as 'pass' | 'fail';
    preparedMods.push({ row, baseRaw, nextMarks, delta, resStatus });
  }

  // Pass 2: atomically apply moderation with CAS fence
  for (const { row, baseRaw, nextMarks, delta, resStatus } of preparedMods) {
    const updRes = await ExternalMark.updateOne(
      { _id: row._id, collegeId, locked: { $ne: true }, verificationStatus: { $in: ['verified', 'moderated'] } },
      {
        $set: {
          rawMarks: baseRaw,
          moderatedMarks: nextMarks,
          graceMarks: delta,
          marksObtained: nextMarks,
          moderationReason: input.reason.trim(),
          moderatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          moderatedAt: now,
          result: resStatus,
          verificationStatus: 'moderated',
        },
        $push: {
          correctionHistory: {
            fromMarks: row.marksObtained,
            toMarks: nextMarks,
            fromStatus: row.markStatus ?? 'present',
            toStatus: row.markStatus ?? 'present',
            reason: `Moderation/Grace: ${input.reason.trim()}`,
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            at: now,
          },
        },
      },
    );

    if (updRes.modifiedCount !== 1) {
      skippedCount++;
      continue;
    }

    if (row.examScriptId) {
      await ExamScript.updateOne(
        { _id: row.examScriptId, collegeId },
        { $set: { evaluationStatus: 'moderated' } },
      );
    }

    if ((row.examType ?? 'regular') === 'regular') {
      await reopenBoardReviewResults(collegeId, [{ studentId: row.studentId, semesterId: row.semesterId }], actor.userName, 'external marks moderated');
    }
    moderatedCount++;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: String(courseOid),
    entityName: `Moderate Marks Session ${input.examSessionId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'moderatedCount', displayName: 'Moderated Marks', oldValue: 0, newValue: moderatedCount }],
    performedBy: actor.userName,
  });

  return { moderatedCount, skippedCount };
}

export async function lockCourseSessionMarks(
  collegeId: string,
  input: { examSessionId: string; courseId: string },
  actor: EvalActor,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const courseOid = toOid(input.courseId, 'courseId');

  const unverified = await ExternalMark.countDocuments({
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    markStatus: { $in: ['present', 'absent', 'withheld', 'malpractice'] },
    verificationStatus: { $in: ['draft', 'submitted'] },
    locked: { $ne: true },
  });
  if (unverified > 0) {
    throw new AppError(409, `${unverified} entered mark record(s) have not passed maker-checker verification yet`);
  }

  const rows = await ExternalMark.find({
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    verificationStatus: { $in: ['verified', 'moderated'] },
    locked: { $ne: true },
  })
    .select('_id examScriptId')
    .lean();

  if (rows.length === 0) {
    throw new AppError(409, 'No verified/moderated marks found ready to lock');
  }

  const now = new Date();
  const markIds = rows.map((r) => r._id);
  const lockRes = await ExternalMark.updateMany(
    { _id: { $in: markIds }, collegeId, locked: { $ne: true }, verificationStatus: { $in: ['verified', 'moderated'] } },
    {
      $set: {
        locked: true,
        verificationStatus: 'locked',
        lockedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        lockedAt: now,
      },
    },
  );

  const lockedScriptIds = await ExternalMark.find({
    _id: { $in: markIds },
    collegeId,
    locked: true,
    lockedAt: now,
  }).distinct('examScriptId');
  const scriptIds = lockedScriptIds.filter(Boolean);
  if (scriptIds.length > 0) {
    await ExamScript.updateMany({ _id: { $in: scriptIds }, collegeId }, { $set: { evaluationStatus: 'locked' } });
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: String(courseOid),
    entityName: `Lock Marks Session ${input.examSessionId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'locked', displayName: 'Locked Marks Count', oldValue: false, newValue: lockRes.modifiedCount }],
    performedBy: actor.userName,
  });

  return { lockedCount: lockRes.modifiedCount };
}

export async function unlockOrCorrectLockedMark(
  collegeId: string,
  markId: string,
  input: {
    action: 'unlock' | 'correct';
    reason: string;
    marksObtained?: number;
    markStatus?: ExternalMarkStatus;
    remarks?: string;
  },
  actor: EvalActor,
) {
  const id = toOid(markId, 'markId');
  const mark = await ExternalMark.findOne({ _id: id, collegeId });
  if (!mark) throw new AppError(404, 'External mark record not found');

  if ((mark.examType ?? 'regular') === 'regular') {
    await assertResultNotLocked(collegeId, mark.studentId, mark.semesterId);
  }

  const now = new Date();
  if (input.action === 'unlock') {
    if (!mark.locked) throw new AppError(409, 'Mark record is not currently locked');
    const updated = await ExternalMark.findOneAndUpdate(
      { _id: id, collegeId, locked: true },
      {
        $set: {
          locked: false,
          verificationStatus: 'submitted',
          unlockReason: input.reason.trim(),
          unlockedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          unlockedAt: now,
        },
        $unset: {
          verifiedBy: 1,
          verifiedAt: 1,
          validatedBy: 1,
          validatedAt: 1,
        },
        $push: {
          correctionHistory: {
            fromMarks: mark.marksObtained,
            toMarks: mark.marksObtained,
            fromStatus: mark.markStatus ?? 'present',
            toStatus: mark.markStatus ?? 'present',
            reason: `Unlocked: ${input.reason.trim()}`,
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            at: now,
          },
        },
      },
      { new: true },
    );
    if (!updated) throw new AppError(409, 'Mark was already unlocked concurrently');
    if (mark.examScriptId) {
      await ExamScript.updateOne({ _id: mark.examScriptId, collegeId }, { $set: { evaluationStatus: 'marks_entered' } });
    }
    await createAuditLog({
      collegeId,
      entityType: 'ExternalMark',
      entityId: String(mark._id),
      entityName: mark.dummyCode ?? String(mark._id),
      action: 'update',
      changes: [{ field: 'locked', displayName: 'Unlock Reason', oldValue: true, newValue: input.reason.trim() }],
      performedBy: actor.userName,
    });
    return updated;
  }

  // Post-lock authorized correction
  const nextStatus: ExternalMarkStatus = input.markStatus ?? (mark.markStatus as ExternalMarkStatus) ?? 'present';
  const nextMarks =
    nextStatus === 'present'
      ? Number(input.marksObtained ?? mark.marksObtained)
      : 0;
  if (nextStatus === 'present' && (Number.isNaN(nextMarks) || nextMarks < 0 || nextMarks > mark.maxMarks)) {
    throw new AppError(400, `Corrected marks must be within 0..${mark.maxMarks}`);
  }

  let externalMinPct = 35;
  if (mark.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(mark.examSessionId)).catch(() => null);
    if (pinned) externalMinPct = Number(pinned.version.externalMinPercent ?? 35);
  }
  const nextResult = computeExternalMarkResult(nextMarks, mark.maxMarks, nextStatus, externalMinPct);

  const correctionUnset: Record<string, 1> = {
    moderatedMarks: 1,
    graceMarks: 1,
    moderationReason: 1,
    verifiedBy: 1,
    verifiedAt: 1,
    validatedBy: 1,
    validatedAt: 1,
  };
  if (nextStatus !== 'present') correctionUnset.rawMarks = 1;

  const updated = await ExternalMark.findOneAndUpdate(
    { _id: id, collegeId, updatedAt: (mark as any).updatedAt },
    {
      $set: {
        marksObtained: nextMarks,
        ...(nextStatus === 'present' ? { rawMarks: nextMarks } : {}),
        markStatus: nextStatus,
        result: nextResult,
        locked: false,
        verificationStatus: nextStatus === 'not_entered' ? 'draft' : 'submitted',
        unlockReason: input.reason.trim(),
        unlockedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        unlockedAt: now,
        ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
      },
      $unset: correctionUnset,
      $push: {
        correctionHistory: {
          fromMarks: mark.marksObtained,
          toMarks: nextMarks,
          fromStatus: mark.markStatus ?? 'present',
          toStatus: nextStatus,
          reason: `Correction: ${input.reason.trim()}`,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: now,
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Mark was modified concurrently; retry correction');

  if (mark.examScriptId) {
    await ExamScript.updateOne({ _id: mark.examScriptId, collegeId }, { $set: { evaluationStatus: 'marks_entered' } });
  }
  if ((mark.examType ?? 'regular') === 'regular') {
    await reopenBoardReviewResults(collegeId, [{ studentId: mark.studentId, semesterId: mark.semesterId }], actor.userName, 'locked mark corrected');
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExternalMark',
    entityId: String(mark._id),
    entityName: mark.dummyCode ?? String(mark._id),
    action: 'update',
    changes: [
      { field: 'marksObtained', displayName: 'Marks Corrected', oldValue: mark.marksObtained, newValue: nextMarks },
      { field: 'reason', displayName: 'Correction Reason', oldValue: null, newValue: input.reason.trim() },
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function listSessionExternalMarks(
  collegeId: string,
  filters: { examSessionId?: string; courseId?: string; verificationStatus?: string },
) {
  const query: Record<string, unknown> = { collegeId };
  if (filters.examSessionId) query.examSessionId = toOid(filters.examSessionId, 'examSessionId');
  if (filters.courseId) query.courseId = toOid(filters.courseId, 'courseId');
  if (filters.verificationStatus) query.verificationStatus = filters.verificationStatus;

  const items = await ExternalMark.find(query)
    .populate({ path: 'studentId', select: 'rollNumber personId', populate: { path: 'personId', select: 'name' } })
    .populate('courseId', 'code name credits type')
    .populate('semesterId', 'name semesterNumber')
    .populate('evaluatorId', 'name kind honorariumPerScript')
    .sort({ updatedAt: -1 })
    .limit(500)
    .lean();

  return { items };
}
