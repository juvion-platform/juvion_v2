import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { ExamRegistration, ExamAttemptCounter } from '../../models/academic-ops/ExamRegistration';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { Backlog } from '../../models/academic-ops/Backlog';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { Student } from '../../models/people/Student';
import { Branch } from '../../models/academic-structure/Branch';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertCollegeRef } from './exam-refs';
import { Programme } from '../../models/academic-structure/Programme';
import { Department } from '../../models/academic-structure/Department';
import { Semester } from '../../models/academic-structure/Semester';
import { Course } from '../../models/academic-ops/Course';
import { evaluateAndPersistRegistrationEligibility } from './exam-eligibility-service';

export interface RegistrationCandidateInput {
  examSessionId: string;
  mode?: 'cohort' | 'individual' | 'backlog' | 'improvement';
  studentIds?: string[];
  programmeId?: string;
  departmentId?: string;
  semesterId?: string;
  courseIds?: string[];
  entries?: Array<{ studentId: string; courseOfferingId: string; semesterId?: string }>;
  allowLateWindow?: boolean;
}

interface ResolvedCandidate {
  studentId: string;
  rollNumber?: string;
  studentName?: string;
  courseOfferingId: string;
  courseId: string;
  courseCode?: string;
  courseName?: string;
  semesterId: string;
}

async function resolveScopedStudentsAndBranchFilter(
  collegeId: string,
  session: any,
  input: RegistrationCandidateInput,
  scope?: AuthScope,
) {
  const studentFilter: Record<string, unknown> = { collegeId: new Types.ObjectId(collegeId), status: 'active' };

  // Session-level programme / department / regulation constraints
  const effectiveProgIds = input.programmeId
    ? [input.programmeId]
    : (session.programmeIds ?? []).map((p: any) => String(p));
  if (effectiveProgIds.length > 0) {
    studentFilter.programmeId = { $in: effectiveProgIds.map((id: string) => new Types.ObjectId(id)) };
  }
  if (session.regulationId) {
    studentFilter.regulationId = new Types.ObjectId(String(session.regulationId));
  }

  let allowedDeptIds: string[] | null = null;
  if (scope?.departmentOnly) {
    const myDept = scope.departmentId ? [String(scope.departmentId)] : [];
    if (myDept.length === 0) throw new AppError(403, 'Department scope has no assigned department');
    if (input.departmentId && !myDept.includes(input.departmentId)) {
      throw new AppError(403, 'Cannot register students outside your department');
    }
    if ((session.departmentIds ?? []).length > 0 && !session.departmentIds.some((d: any) => myDept.includes(String(d)))) {
      throw new AppError(403, 'Examination session belongs to another department');
    }
    allowedDeptIds = myDept;
  } else if (input.departmentId) {
    allowedDeptIds = [input.departmentId];
  } else if ((session.departmentIds ?? []).length > 0) {
    allowedDeptIds = session.departmentIds.map((d: any) => String(d));
  }

  if (allowedDeptIds) {
    const branches = await Branch.find({
      collegeId: new Types.ObjectId(collegeId),
      departmentId: { $in: allowedDeptIds.map((id) => new Types.ObjectId(id)) },
    })
      .select('_id')
      .lean();
    studentFilter.branchId = { $in: branches.map((b) => b._id) };
  }

  if (input.studentIds && input.studentIds.length > 0) {
    studentFilter._id = { $in: input.studentIds.map((id) => new Types.ObjectId(id)) };
  }

  const students = await Student.find(studentFilter)
    .select('_id rollNumber personId branchId programmeId regulationId')
    .populate('personId', 'name')
    .lean();

  if (input.studentIds && input.studentIds.length > 0 && students.length < input.studentIds.length) {
    const foundSet = new Set(students.map((s) => String(s._id)));
    const missingOrOut = input.studentIds.filter((id) => !foundSet.has(id));
    if (missingOrOut.length > 0) {
      throw new AppError(
        403,
        `One or more requested students do not belong to this institution, programme, regulation, or authorized department`,
      );
    }
  }

  return students;
}

async function resolveCandidates(
  collegeId: string,
  input: RegistrationCandidateInput,
  scope?: AuthScope,
  enforceWindow = false,
) {
  const { session, policy, version } = await loadPinnedSessionPolicy(collegeId, input.examSessionId);

  // Selectors narrow the session cohort; they must never replace its boundaries.
  for (const [field, allowed, value] of [
    ['programmeId', session.programmeIds, input.programmeId],
    ['departmentId', session.departmentIds, input.departmentId],
    ['semesterId', session.semesterIds, input.semesterId],
  ] as const) {
    if (value && allowed.length && !allowed.some((id) => String(id) === value)) {
      throw new AppError(400, `${field} is outside this examination session`);
    }
  }
  await Promise.all([
    assertCollegeRef(Programme, collegeId, input.programmeId, 'programmeId'),
    assertCollegeRef(Department, collegeId, input.departmentId, 'departmentId'),
    assertCollegeRef(Semester, collegeId, input.semesterId, 'semesterId'),
  ]);

  if (enforceWindow) {
    if (session.status !== 'registration_open') {
      throw new AppError(
        409,
        `Registration is closed for session "${session.code}" (current status: ${session.status})`,
      );
    }
    const now = new Date();
    const openAt = new Date(session.registrationOpenAt);
    const closeAt =
      input.allowLateWindow !== false && session.lateRegistrationCloseAt
        ? new Date(session.lateRegistrationCloseAt)
        : new Date(session.registrationCloseAt);
    if (now < openAt) {
      throw new AppError(409, `Registration window for ${session.code} opens on ${openAt.toISOString().slice(0, 10)}`);
    }
    if (now > closeAt) {
      throw new AppError(409, `Registration deadline for ${session.code} has passed (${closeAt.toISOString().slice(0, 10)})`);
    }
  }

  if (session.examType === 'supplementary' && !version.allowSupplementary) {
    throw new AppError(409, 'Pinned policy version disables supplementary registrations');
  }
  if (session.examType === 'improvement' && !version.allowImprovement) {
    throw new AppError(409, 'Pinned policy version disables grade-improvement registrations');
  }

  const students = await resolveScopedStudentsAndBranchFilter(collegeId, session, input, scope);
  const studentMap = new Map<string, any>(students.map((s) => [String(s._id), s]));
  const studentIds = students.map((s) => s._id);

  if (studentIds.length === 0) {
    return { session, policy, version, candidates: [] as ResolvedCandidate[] };
  }

  const sessionSemIds: Types.ObjectId[] = input.semesterId
    ? [new Types.ObjectId(input.semesterId)]
    : (session.semesterIds ?? []).map((id: any) => new Types.ObjectId(String(id)));

  const allowedCourseSet = input.courseIds?.length ? new Set(input.courseIds) : null;
  const candidates: ResolvedCandidate[] = [];
  const seenKeys = new Set<string>();

  if (input.entries && input.entries.length > 0) {
    const offeringIds = Array.from(new Set(input.entries.map((e) => e.courseOfferingId)));
    const offerings = await CourseOffering.find({
      _id: { $in: offeringIds.map((id) => new Types.ObjectId(id)) },
      collegeId: new Types.ObjectId(collegeId),
    })
      .populate('courseId', 'code name')
      .lean();
    const offMap = new Map<string, any>(offerings.map((o) => [String(o._id), o]));

    for (const entry of input.entries) {
      const stu = studentMap.get(entry.studentId);
      if (!stu) {
        throw new AppError(403, `Student ${entry.studentId} is outside authorized cohort or institution`);
      }
      const off = offMap.get(entry.courseOfferingId);
      if (!off) {
        throw new AppError(400, `CourseOffering ${entry.courseOfferingId} not found in college`);
      }
      const courseIdStr = String((off.courseId as any)?._id ?? off.courseId);
      if (!courseIdStr) throw new AppError(400, 'CourseOffering lacks a valid courseId');

      const semId = entry.semesterId ?? String(off.semesterId);
      if (semId !== String(off.semesterId) || (session.semesterIds?.length && !session.semesterIds.some((id) => String(id) === semId))) {
        throw new AppError(400, 'Offering semester must match the registration and examination session');
      }
      const course = await Course.findOne({ _id: courseIdStr, collegeId }).lean();
      if (!course || (session.regulationId && String(course.regulationId) !== String(session.regulationId))) {
        throw new AppError(400, 'Course does not belong to the session regulation and institution');
      }
      if (session.examType === 'regular' && !await Enrollment.exists({ collegeId, studentId: entry.studentId, courseOfferingId: entry.courseOfferingId, semesterId: semId, status: 'enrolled' })) {
        throw new AppError(400, 'Student is not enrolled in the selected course offering');
      }
      if (session.examType === 'supplementary' && !await Backlog.exists({ collegeId, studentId: entry.studentId, courseId: courseIdStr, currentStatus: { $ne: 'cleared' } })) {
        throw new AppError(400, 'Student has no uncleared backlog for this course');
      }
      if (session.examType === 'improvement' && !await GradeCard.exists({ collegeId, studentId: entry.studentId, courseId: courseIdStr, result: 'pass' })) {
        throw new AppError(400, 'Student has no passed attempt for this course');
      }
      const dedupKey = `${entry.studentId}|${courseIdStr}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      candidates.push({
        studentId: entry.studentId,
        rollNumber: stu.rollNumber,
        studentName: (stu.personId as any)?.name,
        courseOfferingId: entry.courseOfferingId,
        courseId: courseIdStr,
        courseCode: (off.courseId as any)?.code,
        courseName: (off.courseId as any)?.name,
        semesterId: semId,
      });
    }
    return { session, policy, version, candidates };
  }

  const mode =
    input.mode ??
    (session.examType === 'supplementary'
      ? 'backlog'
      : session.examType === 'improvement'
        ? 'improvement'
        : 'cohort');

  if (mode === 'backlog' || session.examType === 'supplementary') {
    const backlogs = await Backlog.find({
      collegeId: new Types.ObjectId(collegeId),
      studentId: { $in: studentIds },
      currentStatus: { $ne: 'cleared' },
    })
      .populate('courseId', 'code name')
      .lean();

    const courseIds = Array.from(new Set(backlogs.map((b) => b.courseId && (b.courseId as any)._id ? (b.courseId as any)._id : b.courseId)));
    const offerings = courseIds.length
      ? await CourseOffering.find({
          collegeId: new Types.ObjectId(collegeId),
          courseId: { $in: courseIds },
        })
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const offeringByCourse = new Map<string, any>();
    for (const off of offerings) {
      const key = String(off.courseId);
      if (!offeringByCourse.has(key)) offeringByCourse.set(key, off);
    }

    for (const bl of backlogs) {
      const courseObj: any = bl.courseId;
      const courseIdStr = String(courseObj?._id ?? courseObj);
      if (allowedCourseSet && !allowedCourseSet.has(courseIdStr)) continue;
      const off = offeringByCourse.get(courseIdStr);
      if (!off) continue;
      const sid = String(bl.studentId);
      const key = `${sid}|${courseIdStr}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const stu = studentMap.get(sid);
      candidates.push({
        studentId: sid,
        rollNumber: stu?.rollNumber,
        studentName: stu?.personId?.name,
        courseOfferingId: String(off._id),
        courseId: courseIdStr,
        courseCode: courseObj?.code,
        courseName: courseObj?.name,
        semesterId: String(sessionSemIds[0] ?? bl.semesterId ?? off.semesterId),
      });
    }
  } else if (mode === 'improvement' || session.examType === 'improvement') {
    const passedCards = await GradeCard.find({
      collegeId: new Types.ObjectId(collegeId),
      studentId: { $in: studentIds },
      result: 'pass',
      ...(sessionSemIds.length ? { semesterId: { $in: sessionSemIds } } : {}),
    })
      .populate('courseId', 'code name')
      .lean();

    const cIds = Array.from(new Set(passedCards.map((g) => (g.courseId as any)?._id ?? g.courseId)));
    const offerings = cIds.length
      ? await CourseOffering.find({
          collegeId: new Types.ObjectId(collegeId),
          courseId: { $in: cIds },
        })
          .sort({ createdAt: -1 })
          .lean()
      : [];
    const offByCourse = new Map<string, any>();
    for (const o of offerings) {
      const key = String(o.courseId);
      if (!offByCourse.has(key)) offByCourse.set(key, o);
    }

    for (const gc of passedCards) {
      const courseObj: any = gc.courseId;
      const courseIdStr = String(courseObj?._id ?? courseObj);
      if (allowedCourseSet && !allowedCourseSet.has(courseIdStr)) continue;
      const off = offByCourse.get(courseIdStr);
      if (!off) continue;
      const sid = String(gc.studentId);
      const key = `${sid}|${courseIdStr}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const stu = studentMap.get(sid);
      candidates.push({
        studentId: sid,
        rollNumber: stu?.rollNumber,
        studentName: stu?.personId?.name,
        courseOfferingId: String(off._id),
        courseId: courseIdStr,
        courseCode: courseObj?.code,
        courseName: courseObj?.name,
        semesterId: String(sessionSemIds[0] ?? gc.semesterId),
      });
    }
  } else {
    // Regular / mid / practical: enrolled cohort students
    const enrollments = await Enrollment.find({
      collegeId: new Types.ObjectId(collegeId),
      studentId: { $in: studentIds },
      status: 'enrolled',
      ...(sessionSemIds.length ? { semesterId: { $in: sessionSemIds } } : {}),
    }).lean();

    const offIds = Array.from(new Set(enrollments.map((e) => e.courseOfferingId)));
    const offerings = offIds.length
      ? await CourseOffering.find({ _id: { $in: offIds }, collegeId: new Types.ObjectId(collegeId) })
          .populate('courseId', 'code name type')
          .lean()
      : [];
    const offMap = new Map<string, any>(offerings.map((o) => [String(o._id), o]));

    for (const enr of enrollments) {
      const off = offMap.get(String(enr.courseOfferingId));
      if (!off) continue;
      const courseObj: any = off.courseId;
      const courseIdStr = String(courseObj?._id ?? courseObj);
      if (!courseIdStr) continue;
      if (allowedCourseSet && !allowedCourseSet.has(courseIdStr)) continue;
      if (session.examType === 'practical' && courseObj?.type && !['lab', 'practical'].includes(courseObj.type)) {
        continue;
      }
      const sid = String(enr.studentId);
      const key = `${sid}|${courseIdStr}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const stu = studentMap.get(sid);
      candidates.push({
        studentId: sid,
        rollNumber: stu?.rollNumber,
        studentName: stu?.personId?.name,
        courseOfferingId: String(off._id),
        courseId: courseIdStr,
        courseCode: courseObj?.code,
        courseName: courseObj?.name,
        semesterId: String(enr.semesterId),
      });
    }
  }

  return { session, policy, version, candidates };
}

export async function previewExamRegistrations(
  collegeId: string,
  input: RegistrationCandidateInput,
  scope?: AuthScope,
) {
  const { session, version, candidates } = await resolveCandidates(collegeId, input, scope, false);
  if (candidates.length === 0) {
    return {
      examSessionId: String(session._id),
      sessionCode: session.code,
      examType: session.examType,
      policyVersion: version.version,
      maxAttempts: version.maxAttempts,
      rows: [],
      summary: { total: 0, ready: 0, alreadyRegistered: 0, blocked: 0 },
    };
  }

  const studentOids = Array.from(new Set(candidates.map((c) => new Types.ObjectId(c.studentId))));
  const courseOids = Array.from(new Set(candidates.map((c) => new Types.ObjectId(c.courseId))));

  const [existingSessionRows, counters] = await Promise.all([
    ExamRegistration.find({
      collegeId: new Types.ObjectId(collegeId),
      examSessionId: session._id,
      studentId: { $in: studentOids },
      courseId: { $in: courseOids },
    })
      .select('studentId courseId status attemptNumber')
      .lean(),
    ExamAttemptCounter.find({
      collegeId: new Types.ObjectId(collegeId),
      studentId: { $in: studentOids },
      courseId: { $in: courseOids },
    }).lean(),
  ]);

  const existingMap = new Map<string, any>(
    existingSessionRows.map((r) => [`${String(r.studentId)}|${String(r.courseId)}`, r]),
  );
  const counterMap = new Map<string, number>(
    counters.map((c) => [`${String(c.studentId)}|${String(c.courseId)}`, c.attemptsUsed]),
  );

  let ready = 0;
  let alreadyRegistered = 0;
  let blocked = 0;

  const rows = candidates.map((c) => {
    const key = `${c.studentId}|${c.courseId}`;
    const existing = existingMap.get(key);
    const used = counterMap.get(key) ?? 0;

    if (existing && existing.status !== 'cancelled') {
      alreadyRegistered += 1;
      return {
        ...c,
        action: 'already_registered' as const,
        attemptNumber: existing.attemptNumber ?? used,
        maxAttempts: version.maxAttempts,
        existingStatus: existing.status,
        blockReason: 'Already registered in this examination session',
      };
    }

    if (used >= version.maxAttempts) {
      blocked += 1;
      return {
        ...c,
        action: 'blocked' as const,
        attemptNumber: used + 1,
        maxAttempts: version.maxAttempts,
        blockReason: `Maximum attempts reached (${used}/${version.maxAttempts})`,
      };
    }

    ready += 1;
    return {
      ...c,
      action: existing?.status === 'cancelled' ? ('reactivate' as const) : ('create' as const),
      attemptNumber: used + 1,
      maxAttempts: version.maxAttempts,
      blockReason: null,
    };
  });

  return {
    examSessionId: String(session._id),
    sessionCode: session.code,
    examType: session.examType,
    policyVersion: version.version,
    maxAttempts: version.maxAttempts,
    rows,
    summary: { total: rows.length, ready, alreadyRegistered, blocked },
  };
}

export async function commitExamRegistrations(
  collegeId: string,
  input: RegistrationCandidateInput,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const { session, version, candidates } = await resolveCandidates(collegeId, input, scope, true);
  const mappedExamType = ['regular', 'supplementary', 'improvement'].includes(session.examType)
    ? session.examType
    : 'regular';

  const created: any[] = [];
  const reactivated: any[] = [];
  const skipped: Array<{ studentId: string; courseId: string; reason: string }> = [];
  const errors: Array<{ studentId: string; courseId: string; error: string }> = [];

  for (const c of candidates) {
    const collegeOid = new Types.ObjectId(collegeId);
    const studentOid = new Types.ObjectId(c.studentId);
    const courseOid = new Types.ObjectId(c.courseId);

    try {
      const existing = await ExamRegistration.findOne({
        collegeId: collegeOid,
        examSessionId: session._id,
        studentId: studentOid,
        courseId: courseOid,
      });

      if (existing && existing.status !== 'cancelled') {
        skipped.push({ studentId: c.studentId, courseId: c.courseId, reason: 'Already registered in this session' });
        continue;
      }

      // Atomically reserve attempt slot up to `version.maxAttempts`
      let reservedAttemptNumber = 1;
      let reservedCounter = false;

      if (!existing || existing.cancellation?.countsTowardAttemptLimit === false) {
        // Seed counter idempotently (tolerating concurrent upsert E11000) then CAS increment under limit
        await ExamAttemptCounter.updateOne(
          { collegeId: collegeOid, studentId: studentOid, courseId: courseOid },
          { $setOnInsert: { attemptsUsed: 0 } },
          { upsert: true },
        ).catch((err: any) => {
          if (err?.code !== 11000) throw err;
        });
        const counter = await ExamAttemptCounter.findOneAndUpdate(
          {
            collegeId: collegeOid,
            studentId: studentOid,
            courseId: courseOid,
            attemptsUsed: { $lt: version.maxAttempts },
          },
          { $inc: { attemptsUsed: 1 }, $set: { lastSessionId: session._id } },
          { new: true },
        );
        if (!counter) {
          errors.push({
            studentId: c.studentId,
            courseId: c.courseId,
            error: `Maximum attempts (${version.maxAttempts}) exceeded`,
          });
          continue;
        }
        reservedAttemptNumber = counter.attemptsUsed;
        reservedCounter = true;
      } else {
        reservedAttemptNumber = existing.attemptNumber ?? 1;
      }

      try {
        if (existing && existing.status === 'cancelled') {
          const reopened = await ExamRegistration.findOneAndUpdate(
            { _id: existing._id, collegeId: collegeOid, status: 'cancelled' },
            {
              $set: {
                status: 'registered',
                courseOfferingId: new Types.ObjectId(c.courseOfferingId),
                semesterId: new Types.ObjectId(c.semesterId),
                attemptNumber: reservedAttemptNumber,
                isEligible: false,
                eligibilityStatus: 'pending_verification',
                eligibilityReasons: ['Re-registered; awaiting server eligibility verification'],
                registeredAt: new Date(),
                registeredBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
              },
              $unset: { cancellation: 1 },
              $push: {
                eligibilityHistory: {
                  status: 'pending_verification',
                  isEligible: false,
                  reasons: ['Reactivated registration in session'],
                  actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
                  actorName: actor.userName,
                  at: new Date(),
                },
              },
            },
            { new: true },
          );
          if (!reopened) {
            if (reservedCounter) {
              await ExamAttemptCounter.updateOne(
                { collegeId: collegeOid, studentId: studentOid, courseId: courseOid, attemptsUsed: { $gt: 0 } },
                { $inc: { attemptsUsed: -1 } },
              );
            }
            skipped.push({ studentId: c.studentId, courseId: c.courseId, reason: 'Concurrent update' });
            continue;
          }
          reactivated.push(reopened);
        } else {
          const doc = await ExamRegistration.create({
            collegeId: collegeOid,
            examSessionId: session._id,
            studentId: studentOid,
            courseOfferingId: new Types.ObjectId(c.courseOfferingId),
            courseId: courseOid,
            semesterId: new Types.ObjectId(c.semesterId),
            examType: mappedExamType,
            attemptNumber: reservedAttemptNumber,
            isEligible: false,
            eligibilityStatus: 'pending_verification',
            eligibilityReasons: ['Awaiting server-side eligibility verification'],
            feeClearanceStatus: 'pending',
            attendanceClearance: false,
            status: 'registered',
            registeredAt: new Date(),
            registeredBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            eligibilityHistory: [
              {
                status: 'pending_verification',
                isEligible: false,
                reasons: ['Initial registration created'],
                actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
                actorName: actor.userName,
                at: new Date(),
              },
            ],
          });
          created.push(doc);
        }
      } catch (err: any) {
        if (reservedCounter) {
          await ExamAttemptCounter.updateOne(
            { collegeId: collegeOid, studentId: studentOid, courseId: courseOid, attemptsUsed: { $gt: 0 } },
            { $inc: { attemptsUsed: -1 } },
          );
        }
        if (err?.code === 11000) {
          skipped.push({ studentId: c.studentId, courseId: c.courseId, reason: 'Duplicate session registration' });
        } else {
          throw err;
        }
      }
    } catch (err: any) {
      errors.push({ studentId: c.studentId, courseId: c.courseId, error: err?.message || 'Registration error' });
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSession',
    entityId: String(session._id),
    entityName: `${session.code} Bulk Registration`,
    action: 'create',
    changes: [
      { field: 'created', displayName: 'Created', oldValue: null, newValue: created.length },
      { field: 'reactivated', displayName: 'Reactivated', oldValue: null, newValue: reactivated.length },
      { field: 'skipped', displayName: 'Skipped', oldValue: null, newValue: skipped.length },
    ],
    performedBy: actor.userName,
  });

  return {
    examSessionId: String(session._id),
    createdCount: created.length,
    reactivatedCount: reactivated.length,
    skippedCount: skipped.length,
    errorCount: errors.length,
    created,
    reactivated,
    skipped,
    errors,
  };
}

export async function listSessionRegistrations(
  collegeId: string,
  params: {
    examSessionId?: string;
    studentId?: string;
    courseId?: string;
    status?: string;
    eligibilityStatus?: string;
    page?: number;
    limit?: number;
  },
  scope?: AuthScope,
) {
  const { examSessionId, studentId, courseId, status, eligibilityStatus, page = 1, limit = 25 } = params;
  const filter: Record<string, unknown> = { collegeId };
  const andClauses: Record<string, unknown>[] = [];

  if (scope?.selfOnly) {
    if (!scope.studentId) {
      return { items: [], total: 0, page, pages: 0 };
    }
    filter.studentId = scope.studentId;
    scopeNotApplicable(filter);
  } else if (scope?.departmentOnly) {
    const deptBranches = scope.departmentId
      ? (await Branch.find({ collegeId, departmentId: scope.departmentId }).select('_id').lean()).map((b) => b._id)
      : [];
    const stuIds = (await Student.find({ collegeId, branchId: { $in: deptBranches } }).select('_id').lean()).map((s) => s._id);
    filter.studentId = { $in: stuIds };
    scopeNotApplicable(filter);
  } else {
    scopeNotApplicable(filter);
  }

  if (studentId && Types.ObjectId.isValid(studentId)) {
    if (filter.studentId !== undefined) {
      andClauses.push({ studentId: filter.studentId }, { studentId: new Types.ObjectId(studentId) });
      delete filter.studentId;
    } else {
      filter.studentId = studentId;
    }
  }
  if (examSessionId && Types.ObjectId.isValid(examSessionId)) filter.examSessionId = examSessionId;
  if (courseId && Types.ObjectId.isValid(courseId)) filter.courseId = courseId;
  if (status) filter.status = status;
  if (eligibilityStatus) filter.eligibilityStatus = eligibilityStatus;
  if (andClauses.length > 0) filter.$and = andClauses;

  return paginate(ExamRegistration, filter, page, limit, { createdAt: -1 }, [
    { path: 'studentId', select: 'rollNumber personId branchId programmeId', populate: { path: 'personId', select: 'name' } },
    { path: 'courseId', select: 'code name credits type' },
    { path: 'semesterId', select: 'number year' },
    { path: 'examSessionId', select: 'code name examType status' },
  ]);
}

export async function transitionSessionRegistration(
  collegeId: string,
  id: string,
  input: { action: 'approve' | 'reject' | 'cancel'; reason?: string; countsTowardAttemptLimit?: boolean },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid registration identifier');
  const reg = await ExamRegistration.findOne({ _id: id, collegeId });
  if (!reg) throw new AppError(404, 'Examination registration not found');

  if (scope?.departmentOnly) {
    const stu = await Student.findOne({ _id: reg.studentId, collegeId }).select('branchId').lean();
    const branch = stu?.branchId ? await Branch.findOne({ _id: stu.branchId, collegeId }).select('departmentId').lean() : null;
    if (!branch || String(branch.departmentId) !== String(scope.departmentId)) {
      throw new AppError(403, 'Registration belongs to another department');
    }
  }

  if (['appeared', 'absent'].includes(reg.status)) {
    throw new AppError(409, `Cannot ${input.action} registration after student attendance (${reg.status}) is recorded`);
  }

  if (input.action === 'approve') {
    if (reg.status === 'cancelled' || reg.status === 'rejected') {
      throw new AppError(409, `Cannot approve a ${reg.status} registration`);
    }
    if (!reg.examSessionId) throw new AppError(409, 'Registration requires a verified examination session');
    const pinned = await loadPinnedSessionPolicy(collegeId, String(reg.examSessionId));
    const current = await evaluateAndPersistRegistrationEligibility(collegeId, reg, pinned, actor);
    if (!current.decision.isEligible) {
      throw new AppError(409, 'Registration is not eligible; verify attendance, fee clearance, or grant an authorized exception before approving');
    }
    const updated = await ExamRegistration.findOneAndUpdate(
      { _id: id, collegeId, isEligible: true, status: { $in: ['registered', 'approved'] } },
      {
        $set: { status: 'approved' },
        $push: {
          eligibilityHistory: {
            status: current.decision.status,
            isEligible: true,
            reasons: [input.reason || 'Registration approved for examination'],
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            at: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!updated) throw new AppError(409, 'Registration changed concurrently');
    await createAuditLog({
      collegeId,
      entityType: 'ExamRegistration',
      entityId: id,
      entityName: `Reg-${id.slice(-6)}`,
      action: 'update',
      changes: [{ field: 'status', displayName: 'Status', oldValue: reg.status, newValue: 'approved' }],
      performedBy: actor.userName,
    });
    return updated;
  }

  const targetStatus = input.action === 'reject' ? 'rejected' : 'cancelled';
  const prevStatus = reg.status;
  const countsTowardAttemptLimit = Boolean(input.countsTowardAttemptLimit);

  const updated = await ExamRegistration.findOneAndUpdate(
    { _id: id, collegeId, status: { $nin: ['appeared', 'absent', 'cancelled', 'rejected'] } },
    {
      $set: {
        status: targetStatus,
        isEligible: false,
        cancellation: {
          cancelledAt: new Date(),
          cancelledBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          reason: input.reason!,
          countsTowardAttemptLimit,
        },
      },
      $push: {
        eligibilityHistory: {
          status: targetStatus,
          isEligible: false,
          reasons: [input.reason!],
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Registration cannot be modified in its current state');

  if (!countsTowardAttemptLimit && reg.courseId && prevStatus !== 'rejected' && prevStatus !== 'cancelled') {
    await ExamAttemptCounter.updateOne(
      { collegeId: reg.collegeId, studentId: reg.studentId, courseId: reg.courseId, attemptsUsed: { $gt: 0 } },
      { $inc: { attemptsUsed: -1 } },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamRegistration',
    entityId: id,
    entityName: `Reg-${id.slice(-6)}`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Status', oldValue: prevStatus, newValue: targetStatus },
      { field: 'reason', displayName: 'Reason', oldValue: null, newValue: input.reason },
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function getStudentAttemptHistory(
  collegeId: string,
  studentId: string,
  scope?: AuthScope,
) {
  await assertCollegeRef(Student, collegeId, studentId, 'studentId');
  if (scope?.selfOnly && String(scope.studentId) !== String(studentId)) {
    throw new AppError(403, 'Students can view only their own attempt history');
  }
  if (scope?.departmentOnly) {
    const stu = await Student.findOne({ _id: studentId, collegeId }).select('branchId').lean();
    const br = stu?.branchId ? await Branch.findOne({ _id: stu.branchId, collegeId }).select('departmentId').lean() : null;
    if (!br || String(br.departmentId) !== String(scope.departmentId)) {
      throw new AppError(403, 'Student belongs to a different department');
    }
  }

  const [counters, registrations] = await Promise.all([
    ExamAttemptCounter.find({ collegeId, studentId }).populate('courseId', 'code name').lean(),
    ExamRegistration.find({ collegeId, studentId })
      .sort({ createdAt: -1 })
      .populate('courseId', 'code name')
      .populate('examSessionId', 'code name examType status')
      .populate('semesterId', 'number year')
      .lean(),
  ]);

  return { counters, registrations };
}
