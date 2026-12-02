import { assertStudentVisible } from './result-visibility';
import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import type { AuthScope } from '../../shared/rbac/types';
import { ExamRegistration, ExamAttemptCounter } from '../../models/academic-ops/ExamRegistration';
import { AttendanceSummary } from '../../models/academic-ops/AttendanceSummary';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { CondonationRequest } from '../../models/academic-ops/CondonationRequest';
import { Backlog } from '../../models/academic-ops/Backlog';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { Student } from '../../models/people/Student';
import { Branch } from '../../models/academic-structure/Branch';
import { Semester } from '../../models/academic-structure/Semester';
import { courseAttendanceFor } from './attendance-formula';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { evaluateStudentSessionFeeEvidence } from './exam-payment-evidence';
import { decideExamEligibility } from './exam-eligibility-decision';
import { assertCollegeRef } from './exam-refs';

async function assertStudentInDeptScope(collegeId: string, studentId: string, scope?: AuthScope) {
  if (!scope?.departmentOnly) return;
  const stu = await Student.findOne({ _id: studentId, collegeId }).select('branchId').lean();
  const branch = stu?.branchId
    ? await Branch.findOne({ _id: stu.branchId, collegeId }).select('departmentId').lean()
    : null;
  if (!branch || String(branch.departmentId) !== String(scope.departmentId)) {
    throw new AppError(403, 'Student belongs to another department');
  }
}

/**
 * Resolves factual classroom attendance percentage WITHOUT ever letting condonation
 * alter classroom attendance records.
 */
async function resolveFactualAttendancePercent(
  collegeId: string,
  studentId: string,
  courseOfferingId: string,
): Promise<{ percent: number | null; attended: number; held: number }> {
  const summary = await AttendanceSummary.findOne({
    collegeId,
    studentId,
    courseOfferingId,
  }).lean();

  if (summary && typeof summary.totalClasses === 'number' && summary.totalClasses > 0) {
    const rawPct =
      typeof summary.percentage === 'number'
        ? summary.percentage
        : Math.round((summary.attended / summary.totalClasses) * 10000) / 100;
    return { percent: rawPct, attended: summary.attended, held: summary.totalClasses };
  }

  // Fallback: compute live from AttendanceSession / AttendanceRecord via ERP formula
  try {
    const course = await courseAttendanceFor(collegeId, studentId, courseOfferingId);
    if (course.held > 0) {
      return { percent: course.pct, attended: course.attended, held: course.held };
    }
  } catch {
    // Missing enrollment or sessions leaves attendance unavailable -> pending_verification
  }

  return { percent: null, attended: 0, held: 0 };
}

export async function evaluateAndPersistRegistrationEligibility(
  collegeId: string,
  regDoc: any,
  pinned: Awaited<ReturnType<typeof loadPinnedSessionPolicy>>,
  actor: { userId?: string; userName: string },
) {
  const { session, version } = pinned;
  const studentId = String(regDoc.studentId);
  const offeringId = String(regDoc.courseOfferingId);
  const courseId = regDoc.courseId
    ? String(regDoc.courseId)
    : String((await CourseOffering.findOne({ _id: offeringId, collegeId }).select('courseId').lean())?.courseId ?? '');

  // 1. Enrollment / Academic eligibility evidence for the session's examType
  let enrollmentVerified: boolean | null = null;
  let academicEligible: boolean | null = null;

  if (session.examType === 'supplementary') {
    const [bl, latestFail] = await Promise.all([
      Backlog.findOne({ collegeId, studentId, courseId, currentStatus: { $ne: 'cleared' } }).lean(),
      GradeCard.findOne({ collegeId, studentId, courseId, result: { $in: ['fail', 'absent'] } }).lean(),
    ]);
    enrollmentVerified = Boolean(bl || latestFail);
    academicEligible = Boolean(bl || latestFail);
  } else if (session.examType === 'improvement') {
    const passedCard = await GradeCard.findOne({ collegeId, studentId, courseId, result: 'pass' }).lean();
    enrollmentVerified = Boolean(passedCard);
    academicEligible = Boolean(passedCard);
  } else {
    const enr = await Enrollment.findOne({
      collegeId,
      studentId,
      courseOfferingId: offeringId,
      status: 'enrolled',
    }).lean();
    enrollmentVerified = Boolean(enr);
    academicEligible = Boolean(enr);
  }

  // 2. Attempt count vs policy maxAttempts
  const counter = courseId
    ? await ExamAttemptCounter.findOne({ collegeId, studentId, courseId }).lean()
    : null;
  const attemptsUsed = regDoc.attemptNumber ?? counter?.attemptsUsed ?? 1;
  const attemptsAllowed = attemptsUsed <= version.maxAttempts;

  // 3. Factual attendance (no mutation)
  // Repeat attempts use actual course evidence too. Never manufacture 100%
  // attendance merely because the session is supplementary or improvement.
  const att = await resolveFactualAttendancePercent(collegeId, studentId, offeringId);

  // 4. Session-scoped Condonation approval
  const condonation = await CondonationRequest.findOne({
    collegeId,
    examSessionId: session._id,
    studentId,
    courseOfferingId: offeringId,
    status: 'approved',
  })
    .sort({ reviewedAt: -1 })
    .lean();

  // 5. Two-ledger Finance settlement evidence
  const feeEvidence = await evaluateStudentSessionFeeEvidence(collegeId, studentId, String(session._id), {
    semesterId: String(regDoc.semesterId),
    zeroChargeAuthorized: Boolean(regDoc.zeroChargeAuthorized),
    feeWaiverApproved: Boolean(regDoc.feeWaiver?.approved),
    condonationInvoiceId: condonation?.feeInvoiceId ? String(condonation.feeInvoiceId) : undefined,
  });

  // Check if condonation requires fee clearance under live Finance ledger evidence
  const condonationFeeAmount = version.feeConfig?.condonationFeeAmount;
  const condonationFeeRequired = condonationFeeAmount === undefined || condonationFeeAmount > 0;
  const condonationFeeCleared = condonation
    ? condonationFeeRequired
      ? Boolean(feeEvidence.condonationFeeCleared)
      : true
    : false;

  const decision = decideExamEligibility(
    {
      attendanceThreshold: version.attendanceThreshold,
      condonationThreshold: version.condonationThreshold,
      feeClearanceRequired: version.feeClearanceRequired,
      academicEligibilityRequired: version.academicEligibilityRequired,
      allowApprovedExceptions: version.allowApprovedExceptions,
    },
    {
      attendancePercent: att.percent,
      enrollmentVerified,
      academicEligible,
      attemptsAllowed,
      feeClearance: feeEvidence.examFeeClearance,
      condonationApproved: Boolean(condonation),
      condonationFeeCleared,
      approvedException: Boolean(regDoc.approvedException?.approved),
    },
  );

  const feeClearanceStatus =
    feeEvidence.examFeeClearance === 'cleared'
      ? 'cleared'
      : feeEvidence.examFeeClearance === 'outstanding'
        ? 'outstanding'
        : 'pending';

  const updated = await ExamRegistration.findOneAndUpdate(
    { _id: regDoc._id, collegeId },
    {
      $set: {
        isEligible: decision.isEligible,
        eligibilityStatus: decision.status,
        eligibilityReasons: decision.reasons,
        eligibilityEvaluatedAt: new Date(),
        feeClearanceStatus,
        attendanceClearance:
          decision.status === 'eligible' ||
          decision.status === 'approved_exception' ||
          (att.percent !== null && att.percent >= version.attendanceThreshold),
      },
      $push: {
        eligibilityHistory: {
          status: decision.status,
          isEligible: decision.isEligible,
          reasons: decision.reasons,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: new Date(),
        },
      },
    },
    { new: true },
  );

  return {
    registration: updated,
    decision,
    attendance: att,
    feeEvidence,
    condonation: condonation ? { _id: condonation._id, status: condonation.status, feeCleared: condonationFeeCleared } : null,
  };
}

export async function verifySessionEligibility(
  collegeId: string,
  input: { examSessionId: string; studentId?: string; registrationIds?: string[] },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const filter: Record<string, unknown> = {
    collegeId,
    examSessionId: pinned.session._id,
    status: { $nin: ['rejected', 'cancelled'] },
  };

  if (scope?.departmentOnly) {
    const deptBranches = scope.departmentId
      ? (await Branch.find({ collegeId, departmentId: scope.departmentId }).select('_id').lean()).map((b) => b._id)
      : [];
    const deptStudents = (await Student.find({ collegeId, branchId: { $in: deptBranches } }).select('_id').lean()).map((s) => s._id);
    if (input.studentId) {
      await assertStudentInDeptScope(collegeId, input.studentId, scope);
      filter.studentId = new Types.ObjectId(input.studentId);
    } else {
      filter.studentId = { $in: deptStudents };
    }
  } else if (input.studentId) {
    filter.studentId = new Types.ObjectId(input.studentId);
  }

  if (input.registrationIds && input.registrationIds.length > 0) {
    filter._id = { $in: input.registrationIds.map((id) => new Types.ObjectId(id)) };
  }

  const regs = await ExamRegistration.find(filter).lean();
  const results: any[] = [];
  const counts = {
    total: regs.length,
    eligible: 0,
    conditional: 0,
    approved_exception: 0,
    pending_verification: 0,
    ineligible: 0,
  };

  for (const r of regs) {
    const res = await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
    results.push({
      registrationId: String(r._id),
      studentId: String(r.studentId),
      courseId: String(r.courseId ?? ''),
      status: res.decision.status,
      isEligible: res.decision.isEligible,
      reasons: res.decision.reasons,
      attendance: res.attendance,
      feeClearance: res.feeEvidence.examFeeClearance,
    });
    counts[res.decision.status] += 1;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSession',
    entityId: String(pinned.session._id),
    entityName: `${pinned.session.code} Eligibility Verification`,
    action: 'update',
    changes: [{ field: 'eligibilityVerify', displayName: 'Eligibility Run', oldValue: null, newValue: JSON.stringify(counts) }],
    performedBy: actor.userName,
  });

  return { examSessionId: String(pinned.session._id), summary: counts, results };
}

export async function grantRegistrationException(
  collegeId: string,
  registrationId: string,
  reason: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(registrationId)) throw new AppError(400, 'Invalid registration identifier');
  const reg = await ExamRegistration.findOne({ _id: registrationId, collegeId });
  if (!reg) throw new AppError(404, 'Examination registration not found');
  if (!reg.examSessionId) throw new AppError(409, 'Registration is not linked to an ExamSession');
  if (['rejected', 'cancelled'].includes(reg.status)) {
    throw new AppError(409, `Cannot grant exception on a ${reg.status} registration`);
  }
  await assertStudentInDeptScope(collegeId, String(reg.studentId), scope);

  const pinned = await loadPinnedSessionPolicy(collegeId, String(reg.examSessionId));
  if (!pinned.version.allowApprovedExceptions) {
    throw new AppError(409, 'Pinned Examination Policy version prohibits attendance/eligibility exceptions');
  }

  reg.approvedException = {
    approved: true,
    approvedBy: actor.userId ? (new Types.ObjectId(actor.userId) as any) : undefined,
    approvedByName: actor.userName,
    approvedAt: new Date(),
    reason,
  };
  await reg.save();

  const evaluated = await evaluateAndPersistRegistrationEligibility(collegeId, reg.toObject(), pinned, actor);

  await createAuditLog({
    collegeId,
    entityType: 'ExamRegistration',
    entityId: registrationId,
    entityName: `Exception-${registrationId.slice(-6)}`,
    action: 'update',
    changes: [
      { field: 'approvedException', displayName: 'Authorized Exception', oldValue: false, newValue: true },
      { field: 'reason', displayName: 'Reason', oldValue: null, newValue: reason },
    ],
    performedBy: actor.userName,
  });

  return evaluated;
}

export async function submitSessionCondonation(
  collegeId: string,
  input: {
    examSessionId: string;
    studentId: string;
    courseOfferingId: string;
    semesterId: string;
    reason: 'medical' | 'od' | 'family_emergency' | 'other';
    description: string;
    supportingDocuments?: string[];
    classesRequested: number;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly && String(scope.studentId) !== input.studentId) {
    throw new AppError(403, 'Students can submit condonation only for themselves');
  }
  await assertStudentInDeptScope(collegeId, input.studentId, scope);
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);

  const [student, offering] = await Promise.all([
    Student.findOne({ _id: input.studentId, collegeId }).select('_id').lean(),
    CourseOffering.findOne({ _id: input.courseOfferingId, collegeId }).select('_id').lean(),
    assertCollegeRef(Semester, collegeId, input.semesterId, 'semesterId'),
  ]);
  if (!student) throw new AppError(400, 'Student not found in college');
  if (!offering) throw new AppError(400, 'Course offering not found in college');

  const duplicateCond = await CondonationRequest.findOne({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: input.studentId,
    courseOfferingId: input.courseOfferingId,
    status: { $in: ['submitted', 'under_review', 'approved'] },
  }).lean();
  if (duplicateCond) {
    throw new AppError(409, `A ${duplicateCond.status} condonation request already exists for this student and course in this session`);
  }

  const att = await resolveFactualAttendancePercent(collegeId, input.studentId, input.courseOfferingId);
  if (att.percent !== null && att.percent < pinned.version.condonationThreshold) {
    throw new AppError(
      400,
      `Attendance (${att.percent}%) is below policy condonation floor (${pinned.version.condonationThreshold}%)`,
    );
  }

  const shortageClasses =
    att.held > 0
      ? Math.max(0, Math.ceil((pinned.version.attendanceThreshold / 100) * att.held) - att.attended)
      : input.classesRequested;

  const doc = await CondonationRequest.create({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: input.studentId,
    courseOfferingId: input.courseOfferingId,
    semesterId: input.semesterId,
    reason: input.reason,
    description: input.description,
    supportingDocuments: input.supportingDocuments ?? [],
    classesRequested: input.classesRequested,
    attendancePercentAtRequest: att.percent ?? undefined,
    shortageClasses,
    status: 'submitted',
    feeCleared: Number(pinned.version.feeConfig?.condonationFeeAmount ?? 0) === 0,
    history: [
      {
        status: 'submitted',
        actorId: actor.userId ? (new Types.ObjectId(actor.userId) as any) : undefined,
        actorName: actor.userName,
        reason: input.description,
        at: new Date(),
      },
    ],
  });

  await createAuditLog({
    collegeId,
    entityType: 'CondonationRequest',
    entityId: String(doc._id),
    entityName: `Condonation-${String(doc._id).slice(-6)}`,
    action: 'create',
    changes: [],
    performedBy: actor.userName,
  });

  return doc;
}

export async function reviewSessionCondonation(
  collegeId: string,
  id: string,
  decision: 'approved' | 'rejected',
  reviewRemarks: string | undefined,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid condonation request identifier');

  const request = await CondonationRequest.findOne({ _id: id, collegeId }).lean();
  if (!request) throw new AppError(404, 'Condonation request not found');
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot review condonation requests');
  await assertStudentVisible(collegeId, String(request.studentId), scope);
  // CAS transition: never modifies factual AttendanceSummary!
  const doc = await CondonationRequest.findOneAndUpdate(
    { _id: id, collegeId, status: { $in: ['submitted', 'under_review'] } },
    {
      $set: {
        status: decision,
        reviewedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        reviewedAt: new Date(),
        ...(reviewRemarks !== undefined ? { reviewRemarks } : {}),
        linkedToEligibility: decision === 'approved',
      },
      $push: {
        history: {
          status: decision,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          reason: reviewRemarks || `Request ${decision}`,
          at: new Date(),
        },
      },
    },
    { new: true },
  );

  if (!doc) {
    const exists = await CondonationRequest.exists({ _id: id, collegeId });
    if (!exists) throw new AppError(404, 'Condonation request not found');
    throw new AppError(409, 'Condonation request has already been reviewed');
  }

  // Re-verify affected session registration(s) automatically while preserving AttendanceSummary
  if (doc.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(doc.examSessionId));
    const regs = await ExamRegistration.find({
      collegeId,
      examSessionId: doc.examSessionId,
      studentId: doc.studentId,
      courseOfferingId: doc.courseOfferingId,
      status: { $nin: ['rejected', 'cancelled'] },
    }).lean();
    for (const r of regs) {
      await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'CondonationRequest',
    entityId: String(doc._id),
    entityName: `Condonation-${String(doc._id).slice(-6)}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'submitted', newValue: decision }],
    performedBy: actor.userName,
  });

  return doc;
}
