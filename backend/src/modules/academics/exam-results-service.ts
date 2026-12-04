import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { applyAuthScope } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { Course } from '../../models/academic-ops/Course';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { Regulation } from '../../models/academic-structure/Regulation';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { ResultVersion, type IResultVersionCourseSnapshot } from '../../models/academic-ops/ResultVersion';
import { Backlog } from '../../models/academic-ops/Backlog';
import { Student } from '../../models/people/Student';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { computeCIE } from './service';
import {
  assertStudentVisible,
  isSelfScoped,
  overrideReason,
  RESULT_LOCKED_STATUSES,
  scopedStudentIds,
  intersectStudentIds,
} from './result-visibility';
import {
  resolveGradingScale,
  computeCourseOutcome,
  computeTermAndCumulativeMetrics,
  type ComputedCourseOutcome,
  type CourseMarkStatus,
  type CumulativeAttemptSummary,
} from './exam-grading-engine';

export interface ResultsActor {
  userId?: string;
  userName: string;
  role?: string;
}

function toOid(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, `Invalid ${label}`);
  return new Types.ObjectId(id);
}

interface StudentEvaluationPreview {
  studentId: string;
  rollNumber?: string;
  studentName?: string;
  semesterId: string;
  departmentId?: string;
  sgpa: number;
  cgpa: number;
  totalCreditsRegistered: number;
  totalCreditsEarned: number;
  backlogs: number;
  withheldCount: number;
  malpracticeCount: number;
  absentCount: number;
  incompleteCount: number;
  result: 'pass' | 'fail' | 'withheld' | 'incomplete';
  existingStatus?: string;
  isLocked: boolean;
  blockers: string[];
  courses: IResultVersionCourseSnapshot[];
}

async function evaluateSessionCandidates(
  collegeId: string,
  input: {
    examSessionId: string;
    semesterId?: string;
    courseId?: string;
    studentIds?: string[];
    allowSubmittedMarks?: boolean;
  },
  authScope?: AuthScope,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);

  const scopedIds = await scopedStudentIds(collegeId, authScope);
  const explicitIds = input.studentIds?.map((id) => {
    toOid(id, 'studentId');
    return id;
  });
  const effectiveStudentIds = intersectStudentIds(explicitIds, scopedIds);

  const regQuery: Record<string, unknown> = {
    collegeId,
    examSessionId: sessionOid,
    status: { $nin: ['rejected', 'cancelled'] },
  };
  if (input.semesterId) regQuery.semesterId = toOid(input.semesterId, 'semesterId');
  if (input.courseId) regQuery.courseId = toOid(input.courseId, 'courseId');
  if (effectiveStudentIds !== undefined) {
    regQuery.studentId = { $in: effectiveStudentIds.map((id) => new Types.ObjectId(id)) };
  }

  const regs = await ExamRegistration.find(regQuery).lean();
  if (regs.length === 0) {
    return {
      pinned,
      previews: [] as StudentEvaluationPreview[],
      incompleteBlockers: [] as Array<{ studentId: string; courseId: string; reason: string }>,
    };
  }

  const studentIdSet = Array.from(new Set(regs.map((r) => String(r.studentId))));
  const studentOids = studentIdSet.map((id) => new Types.ObjectId(id));
  const courseIdSet = Array.from(new Set(regs.map((r) => String(r.courseId))));
  const courseOids = courseIdSet.map((id) => new Types.ObjectId(id));
  const semesterIdSet = Array.from(new Set(regs.map((r) => String(r.semesterId))));
  const semesterOids = semesterIdSet.map((id) => new Types.ObjectId(id));

  const attemptType = (
    ['supplementary', 'improvement'].includes(pinned.session.examType)
      ? pinned.session.examType
      : 'regular'
  ) as 'regular' | 'supplementary' | 'improvement';

  const [students, courses, offerings, extMarks, rawPriorGradeCards, existingResults, priorBacklogs, publishedSemResults] = await Promise.all([
    Student.find({ _id: { $in: studentOids }, collegeId })
      .populate('personId', 'name')
      .select('_id rollNumber branchId programmeId personId')
      .lean(),
    Course.find({ _id: { $in: courseOids }, collegeId }).lean(),
    CourseOffering.find({ collegeId, semesterId: { $in: semesterOids }, courseId: { $in: courseOids } })
      .select('_id courseId semesterId sectionId')
      .lean(),
    ExternalMark.find({
      collegeId,
      examSessionId: sessionOid,
      studentId: { $in: studentOids },
      courseId: { $in: courseOids },
    }).lean(),
    GradeCard.find({
      collegeId,
      studentId: { $in: studentOids },
      $or: [{ examSessionId: { $ne: sessionOid } }, { examSessionId: { $exists: false } }],
    }).sort({ createdAt: 1, attemptNumber: 1 }).lean(),
    SemesterResult.find({
      collegeId,
      examSessionId: sessionOid,
      studentId: { $in: studentOids },
      semesterId: { $in: semesterOids },
    }).lean(),
    Backlog.find({
      collegeId,
      studentId: { $in: studentOids },
      courseId: { $in: courseOids },
    }).lean(),
    SemesterResult.find({
      collegeId,
      studentId: { $in: studentOids },
      status: 'published',
    }).select('studentId semesterId examSessionId').lean(),
  ]);

  const publishedSessionKeys = new Set<string>();
  const publishedSemKeys = new Set<string>();
  for (const psr of publishedSemResults) {
    const sid = String(psr.studentId);
    if (psr.examSessionId) {
      publishedSessionKeys.add(`${sid}:${String(psr.examSessionId)}`);
    }
    publishedSemKeys.add(`${sid}:${String(psr.semesterId)}`);
  }

  const priorGradeCards = rawPriorGradeCards.filter((gc: any) => {
    const sid = String(gc.studentId);
    if (gc.examSessionId) {
      return publishedSessionKeys.has(`${sid}:${String(gc.examSessionId)}`);
    }
    return publishedSemKeys.has(`${sid}:${String(gc.semesterId)}`);
  });

  const regIds = Array.from(new Set(courses.map((c) => String(c.regulationId)).filter(Boolean)));
  const regulations = regIds.length
    ? await Regulation.find({ _id: { $in: regIds }, collegeId }).lean()
    : [];

  const studentMap = new Map(students.map((s: any) => [String(s._id), s]));
  const courseMap = new Map(courses.map((c: any) => [String(c._id), c]));
  const regulationMap = new Map(regulations.map((r: any) => [String(r._id), r]));
  const offeringByCourseSem = new Map<string, any>();
  for (const off of offerings) {
    offeringByCourseSem.set(`${String(off.courseId)}:${String(off.semesterId)}`, off);
  }
  const extMarkMap = new Map<string, any>();
  for (const m of extMarks) {
    extMarkMap.set(`${String(m.studentId)}:${String(m.courseId)}`, m);
  }
  const srMap = new Map<string, any>();
  for (const sr of existingResults) {
    srMap.set(`${String(sr.studentId)}:${String(sr.semesterId)}`, sr);
  }
  const backlogMap = new Map<string, any>();
  for (const b of priorBacklogs) {
    backlogMap.set(`${String(b.studentId)}:${String(b.courseId)}`, b);
  }
  const priorCardsByStudent = new Map<string, any[]>();
  for (const gc of priorGradeCards) {
    const sid = String(gc.studentId);
    const list = priorCardsByStudent.get(sid) ?? [];
    list.push(gc);
    priorCardsByStudent.set(sid, list);
  }

  // Group registrations by (studentId, semesterId)
  const regsByStudentSem = new Map<string, typeof regs>();
  for (const r of regs) {
    const key = `${String(r.studentId)}:${String(r.semesterId)}`;
    const list = regsByStudentSem.get(key) ?? [];
    list.push(r);
    regsByStudentSem.set(key, list);
  }

  const previews: StudentEvaluationPreview[] = [];
  const incompleteBlockers: Array<{ studentId: string; courseId: string; reason: string }> = [];

  for (const [groupKey, studentRegs] of regsByStudentSem.entries()) {
    const [studentId, semesterId] = groupKey.split(':') as [string, string];
    const student: any = studentMap.get(studentId);
    const existingSr = srMap.get(groupKey);
    const isLocked = Boolean(
      existingSr &&
        ((RESULT_LOCKED_STATUSES as readonly string[]).includes(existingSr.status ?? '') || existingSr.publishedVersionId),
    );

    const blockers: string[] = [];
    const courseOutcomes: ComputedCourseOutcome[] = [];
    const courseSnapshots: IResultVersionCourseSnapshot[] = [];

    // Deduplicate courses per student+semester in case multiple registration rows exist
    const seenCourse = new Set<string>();

    for (const reg of studentRegs) {
      const courseId = String(reg.courseId);
      if (seenCourse.has(courseId)) continue;
      seenCourse.add(courseId);

      const course: any = courseMap.get(courseId);
      if (!course) {
        blockers.push(`Course ${courseId} metadata missing`);
        continue;
      }

      const regulation = course.regulationId ? regulationMap.get(String(course.regulationId)) : undefined;
      const scale = resolveGradingScale(pinned.version as any, regulation as any);

      // Determine CIE internal marks
      let internalMarks = 0;
      let internalMax = Number(pinned.version.internalWeightage ?? 30);
      const offeringId = reg.courseOfferingId
        ? String(reg.courseOfferingId)
        : offeringByCourseSem.get(`${courseId}:${semesterId}`)
          ? String(offeringByCourseSem.get(`${courseId}:${semesterId}`)._id)
          : undefined;

      if (Number(pinned.version.internalWeightage ?? 30) > 0) {
        if (!offeringId) {
          blockers.push(`${course.code}: no course offering found for CIE`);
          incompleteBlockers.push({ studentId, courseId, reason: 'internal_missing' });
        } else {
          try {
            const cie = await computeCIE(collegeId, offeringId, studentId);
            if (!cie.isComplete) {
              blockers.push(`${course.code}: CIE components incomplete`);
              incompleteBlockers.push({ studentId, courseId, reason: 'internal_missing' });
            } else {
              internalMarks = Number(cie.cieMarks ?? 0);
              internalMax = Number(cie.totalCIEMarks ?? internalMax);
            }
          } catch {
            blockers.push(`${course.code}: CIE marks/formula unavailable`);
            incompleteBlockers.push({ studentId, courseId, reason: 'internal_missing' });
          }
        }
      } else {
        internalMax = 0;
      }

      const extMark = extMarkMap.get(`${studentId}:${courseId}`);
      let markStatus: CourseMarkStatus = 'not_entered';
      let externalMarks = 0;
      let externalMax = Number(pinned.version.externalWeightage ?? 70);

      if (!extMark) {
        blockers.push(`${course.code}: external mark missing`);
        incompleteBlockers.push({ studentId, courseId, reason: 'external_missing' });
      } else {
        markStatus = (extMark.markStatus as CourseMarkStatus) ?? (extMark.result === 'absent' ? 'absent' : 'present');
        externalMarks = Number(extMark.marksObtained ?? 0);
        externalMax = Number(extMark.maxMarks ?? externalMax);

        if (markStatus === 'not_entered' || extMark.verificationStatus === 'draft') {
          blockers.push(`${course.code}: external mark not finalized (${extMark.verificationStatus})`);
          incompleteBlockers.push({ studentId, courseId, reason: 'external_not_entered' });
          markStatus = 'not_entered';
        } else if (
          !input.allowSubmittedMarks &&
          extMark.verificationStatus === 'submitted' &&
          extMark.entrySource !== 'legacy'
        ) {
          blockers.push(`${course.code}: external mark awaits maker-checker verification`);
          incompleteBlockers.push({ studentId, courseId, reason: 'external_unverified' });
        }
      }

      const priorCourseAttempts = (priorCardsByStudent.get(studentId) ?? [])
        .filter((gc: any) => String(gc.courseId) === courseId)
        .reduce((maxAcc: number, gc: any) => Math.max(maxAcc, Number(gc.attemptNumber ?? 1)), 0);
      const existingBacklog = backlogMap.get(`${studentId}:${courseId}`);
      const attemptNumber = attemptType === 'regular'
        ? 1
        : Math.max(2, priorCourseAttempts + 1, Number(existingBacklog?.attempts ?? 0) + 1);

      const outcome = computeCourseOutcome(
        {
          courseId,
          courseCode: course.code,
          courseName: course.name,
          courseType: course.type,
          credits: Number(course.credits ?? 0),
          internalMarks,
          internalMax,
          externalMarks,
          externalMax,
          markStatus,
          attemptType,
          attemptNumber,
        },
        pinned.version as any,
        scale,
      );

      courseOutcomes.push(outcome);
      courseSnapshots.push({
        courseId: course._id,
        courseCode: course.code,
        courseName: course.name,
        courseType: course.type,
        credits: outcome.credits,
        internalMarks: outcome.internalMarks,
        internalMax: outcome.internalMax,
        externalMarks: outcome.externalMarks,
        externalMax: outcome.externalMax,
        totalMarks: outcome.totalMarks,
        totalMax: outcome.totalMax,
        percentage: outcome.percentage,
        grade: outcome.grade,
        gradePoints: outcome.gradePoints,
        markStatus: outcome.markStatus,
        result: outcome.result,
        attemptType: outcome.attemptType,
        attemptNumber: outcome.attemptNumber,
        isAuditExcluded: outcome.isAuditExcluded,
      });
    }

    const seenInSession = new Set(courseOutcomes.map((co) => co.courseId));
    const cumulativeHistory: CumulativeAttemptSummary[] = [
      ...(priorCardsByStudent.get(studentId) ?? [])
        .filter((gc: any) => !(attemptType === 'regular' && !gc.examSessionId && String(gc.semesterId) === semesterId && seenInSession.has(String(gc.courseId))))
        .map((gc: any) => ({
          courseId: String(gc.courseId),
          credits: Number(gc.credits ?? 0),
          gradePoints: Number(gc.gradePoints ?? 0),
          result: String(gc.result ?? 'fail'),
          attemptNumber: Number(gc.attemptNumber ?? 1),
          isAuditExcluded: Boolean(gc.isAuditExcluded),
        })),
      ...courseOutcomes.map((co) => ({
        courseId: co.courseId,
        credits: co.credits,
        courseType: co.courseType,
        gradePoints: co.gradePoints,
        result: co.result,
        attemptNumber: co.attemptNumber,
        isAuditExcluded: co.isAuditExcluded,
      })),
    ];

    const metrics = computeTermAndCumulativeMetrics(
      courseOutcomes,
      cumulativeHistory,
      pinned.version as any,
    );

    previews.push({
      studentId,
      rollNumber: student?.rollNumber,
      studentName: student?.personId?.name,
      semesterId,
      departmentId: student?.branchId ? String(student.branchId) : undefined,
      ...metrics,
      existingStatus: existingSr?.status,
      isLocked,
      blockers,
      courses: courseSnapshots,
    });
  }

  return { pinned, previews, incompleteBlockers };
}

export async function previewSessionResults(
  collegeId: string,
  input: {
    examSessionId: string;
    semesterId?: string;
    courseId?: string;
    studentIds?: string[];
    allowSubmittedMarks?: boolean;
  },
  authScope?: AuthScope,
) {
  const { pinned, previews, incompleteBlockers } = await evaluateSessionCandidates(collegeId, input, authScope);

  return {
    examSession: {
      _id: pinned.session._id,
      code: pinned.session.code,
      name: pinned.session.name,
      examType: pinned.session.examType,
    },
    policy: {
      policyId: pinned.policy._id,
      code: pinned.policy.code,
      name: pinned.policy.name,
      policyVersion: pinned.version.version,
      attemptSelection: pinned.version.attemptSelection,
      failedCreditTreatment: pinned.version.failedCreditTreatment,
      approvalHierarchy: pinned.version.approvalHierarchy,
      scaleSource: resolveGradingScale(pinned.version as any).source,
    },
    summary: {
      totalStudents: previews.length,
      readyStudents: previews.filter((p) => p.blockers.length === 0 && !p.isLocked).length,
      blockedStudents: previews.filter((p) => p.blockers.length > 0).length,
      lockedStudents: previews.filter((p) => p.isLocked).length,
      passStudents: previews.filter((p) => p.result === 'pass').length,
      failStudents: previews.filter((p) => p.result === 'fail').length,
      withheldStudents: previews.filter((p) => p.result === 'withheld').length,
    },
    incompleteBlockers,
    previews,
  };
}

export async function computeSessionResults(
  collegeId: string,
  input: {
    examSessionId: string;
    semesterId?: string;
    courseId?: string;
    studentIds?: string[];
    allowSubmittedMarks?: boolean;
  },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const { pinned, previews, incompleteBlockers } = await evaluateSessionCandidates(
    collegeId,
    { ...input, allowSubmittedMarks: false },
    authScope,
  );
  if (previews.length === 0) {
    throw new AppError(404, 'No eligible student registrations found in this exam session');
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const sessionOid = pinned.session._id;
  const attemptType = (
    ['supplementary', 'improvement'].includes(pinned.session.examType)
      ? pinned.session.examType
      : 'regular'
  ) as 'regular' | 'supplementary' | 'improvement';

  const processed: string[] = [];
  const skippedLocked: string[] = [];
  const skippedIncomplete: string[] = [];

  for (const prev of previews) {
    if (prev.isLocked) {
      skippedLocked.push(prev.studentId);
      continue;
    }
    if (prev.blockers.length > 0 || prev.result === 'incomplete') {
      skippedIncomplete.push(prev.studentId);
      continue;
    }

    const stuOid = toOid(prev.studentId, 'studentId');
    const semOid = toOid(prev.semesterId, 'semesterId');

    // CAS upsert SemesterResult FIRST (refusing overwrite if approved or published concurrently)
    let sr: any = null;
    try {
      sr = await SemesterResult.findOneAndUpdate(
        {
          collegeId,
          examSessionId: sessionOid,
          studentId: stuOid,
          semesterId: semOid,
          status: { $nin: [...RESULT_LOCKED_STATUSES] },
          $or: [{ publishedVersionId: { $exists: false } }, { publishedVersionId: null }],
        },
        {
          $setOnInsert: {
            collegeId,
            examSessionId: sessionOid,
            studentId: stuOid,
            semesterId: semOid,
            currentVersion: 1,
          },
          $set: {
            policyId: pinned.policy._id,
            policyVersion: pinned.version.version,
            attemptType,
            sgpa: prev.sgpa,
            cgpa: prev.cgpa,
            totalCreditsRegistered: prev.totalCreditsRegistered,
            totalCreditsEarned: prev.totalCreditsEarned,
            backlogs: prev.backlogs,
            withheldCount: prev.withheldCount,
            malpracticeCount: prev.malpracticeCount,
            absentCount: prev.absentCount,
            result: prev.result,
            status: 'computed',
          },
          $unset: {
            deptVerifiedBy: 1,
            deptVerifiedAt: 1,
            boardReviewedBy: 1,
            boardReviewedAt: 1,
            boardDecision: 1,
          },
        },
        { upsert: true, new: true },
      );
    } catch (err: any) {
      if (err?.code === 11000) {
        skippedLocked.push(prev.studentId);
        continue;
      }
      throw err;
    }

    const verNum = Number(sr.currentVersion ?? 1);
    let rv: any = null;
    try {
      rv = await ResultVersion.findOneAndUpdate(
        {
          collegeId,
          studentId: stuOid,
          examSessionId: sessionOid,
          version: verNum,
          status: { $nin: ['approved', 'published', 'superseded'] },
        },
        {
          $setOnInsert: {
            collegeId,
            examSessionId: sessionOid,
            semesterId: semOid,
            studentId: stuOid,
            semesterResultId: sr._id,
            version: verNum,
            isCorrection: verNum > 1,
          },
          $set: {
            status: 'computed',
            policyId: pinned.policy._id,
            policyVersion: pinned.version.version,
            attemptType,
            sgpa: prev.sgpa,
            cgpa: prev.cgpa,
            totalCreditsRegistered: prev.totalCreditsRegistered,
            totalCreditsEarned: prev.totalCreditsEarned,
            backlogs: prev.backlogs,
            result: prev.result,
            promotionStatus: sr.promotionStatus ?? 'pending',
            courses: prev.courses,
            computedBy: actorOid,
            computedByName: actor.userName,
            computedAt: now,
          },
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
        { upsert: true, new: true },
      );
    } catch (err: any) {
      if (err?.code === 11000) {
        skippedLocked.push(prev.studentId);
        continue;
      }
      throw err;
    }

    await SemesterResult.updateOne(
      { _id: sr._id, collegeId, status: 'computed' },
      { $set: { latestResultVersionId: rv._id } },
    );

    // Persist session-scoped GradeCards & pre-approval Backlogs AFTER SemesterResult + ResultVersion CAS succeed
    for (const c of prev.courses) {
      try {
        await GradeCard.findOneAndUpdate(
          { collegeId, examSessionId: sessionOid, studentId: stuOid, courseId: c.courseId },
          {
            $set: {
              collegeId,
              examSessionId: sessionOid,
              semesterId: semOid,
              studentId: stuOid,
              courseId: c.courseId,
              internalMarks: c.internalMarks,
              internalMax: c.internalMax,
              externalMarks: c.externalMarks,
              externalMax: c.externalMax,
              totalMarks: c.totalMarks,
              totalMax: c.totalMax,
              percentage: c.percentage,
              grade: c.grade,
              gradePoints: c.gradePoints,
              credits: c.credits,
              markStatus: c.markStatus,
              result: c.result,
              attemptType: c.attemptType,
              attemptNumber: c.attemptNumber,
              policyId: pinned.policy._id,
              policyVersion: pinned.version.version,
              resultVersion: verNum,
              isAuditExcluded: c.isAuditExcluded,
            },
          },
          { upsert: true, new: true },
        );
      } catch (err: any) {
        if (err?.code !== 11000) throw err;
      }

      if (c.result !== 'pass') {
        await Backlog.findOneAndUpdate(
          { collegeId, studentId: stuOid, courseId: c.courseId },
          {
            $setOnInsert: {
              collegeId,
              studentId: stuOid,
              courseId: c.courseId,
              semesterId: semOid,
              originalExamType: attemptType === 'supplementary' ? 'supplementary' : 'regular',
              currentStatus: 'created',
              examSessionId: sessionOid,
            },
            $set: {
              attempts: c.attemptNumber,
              lastExamSessionId: sessionOid,
              lastMarkStatus: c.markStatus,
              resultVersion: verNum,
            },
          },
          { upsert: true, new: true },
        );
      } else if (attemptType === 'regular') {
        await Backlog.deleteOne({
          collegeId,
          studentId: stuOid,
          courseId: c.courseId,
          examSessionId: sessionOid,
          currentStatus: { $in: ['created', 'persists'] },
        });
      }
    }

    processed.push(prev.studentId);
  }

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Result Computation`,
    action: 'create',
    changes: [
      {
        field: 'computedCount',
        displayName: 'Results Computed',
        oldValue: 0,
        newValue: `${processed.length} computed, ${skippedLocked.length} locked skipped, ${skippedIncomplete.length} incomplete skipped`,
      },
    ],
    performedBy: actor.userName,
  });

  return {
    examSessionId: String(sessionOid),
    policyVersion: pinned.version.version,
    processedCount: processed.length,
    skippedLocked,
    skippedIncomplete,
    incompleteBlockers,
  };
}

async function resolveTransitionTargets(
  collegeId: string,
  input: { examSessionId: string; semesterId?: string; studentIds?: string[] },
  allowedFromStatuses: string[],
  authScope?: AuthScope,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const scoped = await scopedStudentIds(collegeId, authScope);
  const explicit = input.studentIds?.map((id) => {
    toOid(id, 'studentId');
    return id;
  });
  const effectiveIds = intersectStudentIds(explicit, scoped);

  const filter: Record<string, unknown> = {
    collegeId,
    examSessionId: sessionOid,
    status: { $in: allowedFromStatuses },
    result: { $ne: 'incomplete' },
  };
  if (input.semesterId) filter.semesterId = toOid(input.semesterId, 'semesterId');
  if (effectiveIds !== undefined) {
    filter.studentId = { $in: effectiveIds.map((id) => new Types.ObjectId(id)) };
  }

  const rows = await SemesterResult.find(filter).select('_id studentId semesterId latestResultVersionId currentVersion status').lean();
  return { pinned, sessionOid, rows };
}

export async function deptVerifyResults(
  collegeId: string,
  input: { examSessionId: string; semesterId?: string; studentIds?: string[]; remarks?: string },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const { pinned, sessionOid, rows } = await resolveTransitionTargets(
    collegeId,
    input,
    ['computed'],
    authScope,
  );
  const hierarchy = pinned.version.approvalHierarchy ?? ['board_review', 'principal_approval', 'published'];
  if (!hierarchy.includes('dept_verification')) {
    throw new AppError(409, 'Pinned exam policy does not include department verification in its approval hierarchy');
  }
  if (rows.length === 0) {
    throw new AppError(409, 'No computed results in your scope ready for department verification');
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const remarksText = input.remarks?.trim();
  const ids = rows.map((r) => r._id);
  const res = await SemesterResult.updateMany(
    { _id: { $in: ids }, collegeId, status: 'computed', result: { $ne: 'incomplete' } },
    {
      $set: {
        status: 'dept_verified',
        ...(actorOid ? { deptVerifiedBy: actorOid } : {}),
        deptVerifiedAt: now,
      },
    },
  );

  const transitioned = await SemesterResult.find({ _id: { $in: ids }, collegeId, status: 'dept_verified', deptVerifiedAt: now })
    .select('latestResultVersionId')
    .lean();
  const rvIds = transitioned.map((r) => r.latestResultVersionId).filter(Boolean);
  if (rvIds.length > 0) {
    await ResultVersion.updateMany(
      { _id: { $in: rvIds }, collegeId, status: 'computed' },
      {
        $set: {
          status: 'dept_verified',
          ...(actorOid ? { verifiedBy: actorOid } : {}),
          verifiedByName: actor.userName,
          verifiedAt: now,
        },
      },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Dept Verification`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Department Verification', oldValue: 'computed', newValue: `dept_verified (${res.modifiedCount})` },
      ...(remarksText ? [{ field: 'remarks', displayName: 'Verification Remarks', oldValue: null, newValue: remarksText }] : []),
    ],
    performedBy: actor.userName,
  });

  return { verifiedCount: res.modifiedCount };
}

export async function boardReviewResults(
  collegeId: string,
  input: { examSessionId: string; semesterId?: string; studentIds?: string[]; boardDecision?: string },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const sessionOid = toOid(input.examSessionId, 'examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const hierarchy = pinned.version.approvalHierarchy ?? ['board_review', 'principal_approval', 'published'];
  const allowedFrom = hierarchy.includes('dept_verification') ? ['dept_verified'] : ['computed', 'dept_verified'];

  const { rows } = await resolveTransitionTargets(collegeId, input, allowedFrom, authScope);
  if (rows.length === 0) {
    const needMsg = hierarchy.includes('dept_verification')
      ? 'No department-verified results found ready for Exam Board review'
      : 'No computed or verified results found ready for Exam Board review';
    throw new AppError(409, needMsg);
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const ids = rows.map((r) => r._id);
  const res = await SemesterResult.updateMany(
    { _id: { $in: ids }, collegeId, status: { $in: allowedFrom }, result: { $ne: 'incomplete' } },
    {
      $set: {
        status: 'board_review',
        ...(input.boardDecision ? { boardDecision: input.boardDecision.trim() } : {}),
        ...(actorOid ? { boardReviewedBy: actorOid } : {}),
        boardReviewedAt: now,
      },
    },
  );

  const transitioned = await SemesterResult.find({ _id: { $in: ids }, collegeId, status: 'board_review', boardReviewedAt: now })
    .select('latestResultVersionId')
    .lean();
  const rvIds = transitioned.map((r) => r.latestResultVersionId).filter(Boolean);
  if (rvIds.length > 0) {
    await ResultVersion.updateMany(
      { _id: { $in: rvIds }, collegeId, status: { $in: allowedFrom } },
      {
        $set: {
          status: 'board_review',
          ...(input.boardDecision ? { boardDecision: input.boardDecision.trim() } : {}),
          ...(actorOid ? { boardReviewedBy: actorOid } : {}),
          boardReviewedByName: actor.userName,
          boardReviewedAt: now,
        },
      },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Board Review`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Board Review', oldValue: allowedFrom.join('|'), newValue: `board_review (${res.modifiedCount})` }],
    performedBy: actor.userName,
  });

  return { reviewedCount: res.modifiedCount };
}

export async function approveSessionResults(
  collegeId: string,
  input: { examSessionId: string; semesterId?: string; studentIds?: string[]; reason?: string },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const override = overrideReason(actor.role, input.reason);
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const hierarchy = pinned.version.approvalHierarchy ?? ['board_review', 'principal_approval', 'published'];
  const allowedFrom = hierarchy.includes('board_review')
    ? ['board_review']
    : hierarchy.includes('dept_verification')
      ? ['dept_verified', 'board_review']
      : ['computed', 'dept_verified', 'board_review'];

  const { sessionOid, rows } = await resolveTransitionTargets(collegeId, input, allowedFrom, authScope);
  if (rows.length === 0) {
    throw new AppError(409, 'No board-reviewed results found ready for Principal approval');
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const ids = rows.map((r) => r._id);
  const reasonText = input.reason?.trim();

  // IMPORTANT (AC15.2): Approval freezes marks & grades WITHOUT publishing to students!
  const res = await SemesterResult.updateMany(
    { _id: { $in: ids }, collegeId, status: { $in: allowedFrom }, result: { $ne: 'incomplete' } },
    {
      $set: {
        status: 'approved',
        ...(reasonText ? { approvalReason: reasonText } : {}),
        ...(actorOid ? { approvedBy: actorOid } : {}),
        approvedAt: now,
      },
    },
  );

  const transitioned = await SemesterResult.find({ _id: { $in: ids }, collegeId, status: 'approved', approvedAt: now })
    .select('latestResultVersionId')
    .lean();
  const rvIds = transitioned.map((r) => r.latestResultVersionId).filter(Boolean);
  if (rvIds.length > 0) {
    await ResultVersion.updateMany(
      { _id: { $in: rvIds }, collegeId, status: { $in: allowedFrom } },
      {
        $set: {
          status: 'approved',
          ...(reasonText ? { approvalReason: reasonText } : {}),
          ...(actorOid ? { approvedBy: actorOid } : {}),
          approvedByName: actor.userName,
          approvedAt: now,
        },
      },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Result Approval`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Result Approval', oldValue: allowedFrom.join('|'), newValue: `approved (${res.modifiedCount})` },
      ...(override ? [{ field: 'override', displayName: 'Administrator override', oldValue: null, newValue: `${actor.role}: ${override}` }] : []),
    ],
    performedBy: actor.userName,
  });

  return { approvedCount: res.modifiedCount };
}

export async function publishSessionResults(
  collegeId: string,
  input: { examSessionId: string; semesterId?: string; studentIds?: string[]; reason?: string },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const override = overrideReason(actor.role, input.reason);
  const { pinned, sessionOid, rows } = await resolveTransitionTargets(
    collegeId,
    input,
    ['approved'],
    authScope,
  );
  if (rows.length === 0) {
    throw new AppError(409, 'Only Principal-approved results can be published; approve results first');
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const ids = rows.map((r) => r._id);

  let publishedCount = 0;
  for (const r of rows) {
    const targetRvId = r.latestResultVersionId;
    const pendingRv: any = targetRvId
      ? await ResultVersion.findOne({ _id: targetRvId, collegeId, status: 'approved' }).lean()
      : null;

    const derivedWithheld = pendingRv
      ? (pendingRv.courses ?? []).filter((c: any) => c.markStatus === 'withheld').length
      : undefined;
    const derivedMalpractice = pendingRv
      ? (pendingRv.courses ?? []).filter((c: any) => c.markStatus === 'malpractice').length
      : undefined;
    const derivedAbsent = pendingRv
      ? (pendingRv.courses ?? []).filter((c: any) => c.markStatus === 'absent').length
      : undefined;

    const upd = await SemesterResult.findOneAndUpdate(
      {
        _id: r._id,
        collegeId,
        status: 'approved',
        result: { $ne: 'incomplete' },
        ...(targetRvId ? { latestResultVersionId: targetRvId } : {}),
      },
      {
        $set: {
          status: 'published',
          publishedAt: now,
          ...(actorOid ? { publishedBy: actorOid } : {}),
          ...(targetRvId ? { publishedVersionId: targetRvId } : {}),
          ...(pendingRv
            ? {
                sgpa: pendingRv.sgpa,
                cgpa: pendingRv.cgpa,
                totalCreditsRegistered: pendingRv.totalCreditsRegistered,
                totalCreditsEarned: pendingRv.totalCreditsEarned,
                backlogs: pendingRv.backlogs,
                result: pendingRv.result,
                withheldCount: derivedWithheld,
                malpracticeCount: derivedMalpractice,
                absentCount: derivedAbsent,
              }
            : {}),
        },
      },
      { new: true },
    );
    if (!upd) continue;
    publishedCount++;

    const resolvedRvId = upd.latestResultVersionId ?? targetRvId;
    let publishedRv: any = null;
    if (resolvedRvId) {
      publishedRv = await ResultVersion.findOneAndUpdate(
        { _id: resolvedRvId, collegeId, status: 'approved' },
        {
          $set: {
            status: 'published',
            ...(actorOid ? { publishedBy: actorOid } : {}),
            publishedByName: actor.userName,
            publishedAt: now,
          },
        },
        { new: true },
      ).lean();
    }

    const verNum = Number(publishedRv?.version ?? upd.currentVersion ?? 1);
    if (publishedRv?._id) {
      await ResultVersion.updateMany(
        {
          collegeId,
          semesterResultId: upd._id,
          _id: { $ne: publishedRv._id },
          version: { $lt: verNum },
          status: { $in: ['published', 'approved', 'computed', 'dept_verified', 'board_review'] },
        },
        {
          $set: {
            status: 'superseded',
            supersededByVersionId: publishedRv._id,
            supersededAt: now,
          },
        },
      );
    }
    for (const pc of publishedRv?.courses ?? []) {
      await GradeCard.findOneAndUpdate(
        { collegeId, examSessionId: sessionOid, studentId: upd.studentId, courseId: pc.courseId },
        {
          $set: {
            semesterId: upd.semesterId,
            internalMarks: pc.internalMarks,
            internalMax: pc.internalMax,
            externalMarks: pc.externalMarks,
            externalMax: pc.externalMax,
            totalMarks: pc.totalMarks,
            totalMax: pc.totalMax,
            percentage: pc.percentage,
            grade: pc.grade,
            gradePoints: pc.gradePoints,
            credits: pc.credits,
            markStatus: pc.markStatus,
            result: pc.result,
            attemptType: pc.attemptType,
            attemptNumber: pc.attemptNumber,
            policyId: upd.policyId ?? pinned.policy._id,
            policyVersion: upd.policyVersion ?? pinned.version.version,
            resultVersion: verNum,
            isAuditExcluded: Boolean(pc.isAuditExcluded),
          },
        },
        { upsert: true, new: true },
      );

      if (pc.result === 'pass') {
        await Backlog.updateOne(
          { collegeId, studentId: upd.studentId, courseId: pc.courseId, currentStatus: { $ne: 'cleared' } },
          {
            $set: {
              currentStatus: 'cleared',
              clearedInSemesterId: upd.semesterId,
              clearedBySessionId: sessionOid,
              clearedGrade: pc.grade,
              clearedAt: now,
              resultVersion: verNum,
            },
          },
        );
      } else {
        await Backlog.findOneAndUpdate(
          { collegeId, studentId: upd.studentId, courseId: pc.courseId },
          {
            $setOnInsert: {
              collegeId,
              studentId: upd.studentId,
              courseId: pc.courseId,
              semesterId: upd.semesterId,
              originalExamType: upd.attemptType === 'supplementary' ? 'supplementary' : 'regular',
              examSessionId: sessionOid,
            },
            $set: {
              currentStatus: 'created',
              attempts: pc.attemptNumber,
              lastExamSessionId: sessionOid,
              lastMarkStatus: pc.markStatus,
              resultVersion: verNum,
            },
            $unset: {
              clearedInSemesterId: 1,
              clearedBySessionId: 1,
              clearedGrade: 1,
              clearedAt: 1,
            },
          },
          { upsert: true, new: true },
        );
      }
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'SemesterResult',
    entityId: String(sessionOid),
    entityName: `${pinned.session.code} Result Publication`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Result Publication', oldValue: 'approved', newValue: `published (${publishedCount}/${ids.length})` },
      ...(override ? [{ field: 'override', displayName: 'Administrator override', oldValue: null, newValue: `${actor.role}: ${override}` }] : []),
    ],
    performedBy: actor.userName,
  });

  return { publishedCount };
}

/**
 * Controlled Post-Publication Correction (AC15.2):
 * Recomputes a student's published/approved result from current verified/corrected marks,
 * supersedes the prior ResultVersion snapshot, creates immutable ResultVersion v(n+1),
 * and returns SemesterResult to `computed` so it undergoes fresh verification, approval & republication.
 */
export async function correctPublishedResult(
  collegeId: string,
  semesterResultId: string,
  input: {
    reason: string;
    allowSubmittedMarks?: boolean;
    markAdjustments?: Array<{ courseId: string; externalMarks?: number; markStatus?: 'present' | 'absent' | 'withheld' | 'malpractice' }>;
  },
  actor: ResultsActor,
  authScope?: AuthScope,
) {
  const srId = toOid(semesterResultId, 'semesterResultId');
  const existing = await SemesterResult.findOne({ _id: srId, collegeId }).lean();
  if (!existing) throw new AppError(404, 'Semester result not found');

  await assertStudentVisible(collegeId, String(existing.studentId), authScope);
  const override = overrideReason(actor.role, input.reason);
  if (!existing.examSessionId) {
    throw new AppError(409, 'Only session-linked results support versioned correction');
  }
  if (!(RESULT_LOCKED_STATUSES as readonly string[]).includes(existing.status ?? '')) {
    throw new AppError(409, 'Result is not approved or published; recompute directly before publication');
  }

  const now = new Date();
  const actorOid = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  const pinnedForAdjust = input.markAdjustments?.length
    ? await loadPinnedSessionPolicy(collegeId, String(existing.examSessionId))
    : null;

  interface PriorExternalSnapshot {
    _id: unknown;
    marksObtained: unknown;
    rawMarks: unknown;
    markStatus: unknown;
    result: unknown;
    verificationStatus: unknown;
    correctionHistory: unknown[];
  }
  const priorExternalState: PriorExternalSnapshot[] = [];
  const preparedAdjustments: Array<{
    ext: any;
    nextMarks: number;
    nextStatus: 'present' | 'absent' | 'withheld' | 'malpractice';
    nextExtRes: 'pass' | 'fail' | 'absent';
  }> = [];

  if (input.markAdjustments?.length && pinnedForAdjust) {
    const extMinPct = Number(pinnedForAdjust.version.externalMinPercent ?? 35);
    // Pass 1: validate every mark adjustment & bounds before mutating any ExternalMark
    for (const adj of input.markAdjustments) {
      const cid = toOid(adj.courseId, 'courseId');
      const ext = await ExternalMark.findOne({
        collegeId,
        examSessionId: existing.examSessionId,
        studentId: existing.studentId,
        courseId: cid,
      }).lean();
      if (!ext) throw new AppError(404, `External mark for course ${adj.courseId} not found`);
      const nextStatus = (adj.markStatus ?? (ext.markStatus as any) ?? 'present') as 'present' | 'absent' | 'withheld' | 'malpractice';
      const nextMarks = nextStatus === 'present' ? Number(adj.externalMarks ?? ext.marksObtained) : 0;
      if (nextStatus === 'present' && (Number.isNaN(nextMarks) || nextMarks < 0 || nextMarks > ext.maxMarks)) {
        throw new AppError(400, `Adjusted marks ${nextMarks} out of bounds 0..${ext.maxMarks}`);
      }
      const nextExtRes =
        nextStatus === 'present'
          ? (ext.maxMarks > 0 && (nextMarks / ext.maxMarks) * 100 >= extMinPct ? 'pass' : 'fail')
          : nextStatus === 'absent'
            ? 'absent'
            : 'fail';
      priorExternalState.push({
        _id: ext._id,
        marksObtained: ext.marksObtained,
        rawMarks: ext.rawMarks,
        markStatus: ext.markStatus,
        result: ext.result,
        verificationStatus: ext.verificationStatus,
        correctionHistory: Array.isArray(ext.correctionHistory) ? [...ext.correctionHistory] : [],
      });
      preparedAdjustments.push({ ext, nextMarks, nextStatus, nextExtRes });
    }
  }

  const rollbackExternalAdjustments = async () => {
    for (const snap of priorExternalState) {
      await ExternalMark.updateOne(
        { _id: snap._id, collegeId },
        {
          $set: {
            marksObtained: snap.marksObtained,
            markStatus: snap.markStatus,
            result: snap.result,
            verificationStatus: snap.verificationStatus,
            correctionHistory: snap.correctionHistory,
            ...(snap.rawMarks !== undefined ? { rawMarks: snap.rawMarks } : {}),
          },
          ...(snap.rawMarks === undefined ? { $unset: { rawMarks: 1 } } : {}),
        },
      );
    }
  };

  for (const item of preparedAdjustments) {
    await ExternalMark.updateOne(
      { _id: item.ext._id, collegeId },
      {
        $set: {
          marksObtained: item.nextMarks,
          markStatus: item.nextStatus,
          result: item.nextExtRes,
          verificationStatus: 'verified',
          ...(item.nextStatus === 'present' ? { rawMarks: item.nextMarks } : {}),
        },
        $push: {
          correctionHistory: {
            fromMarks: item.ext.marksObtained,
            toMarks: item.nextMarks,
            fromStatus: item.ext.markStatus ?? 'present',
            toStatus: item.nextStatus,
            reason: `Result v+1 correction: ${input.reason.trim()}`,
            actorId: actorOid,
            actorName: actor.userName,
            at: now,
          },
        },
      },
    );
  }

  let evaluated: Awaited<ReturnType<typeof evaluateSessionCandidates>>;
  try {
    evaluated = await evaluateSessionCandidates(
      collegeId,
      {
        examSessionId: String(existing.examSessionId),
        semesterId: String(existing.semesterId),
        studentIds: [String(existing.studentId)],
        allowSubmittedMarks: false,
      },
      authScope,
    );
  } catch (err) {
    await rollbackExternalAdjustments();
    throw err;
  }

  const { pinned, previews } = evaluated;
  const prev = previews.find((p) => p.studentId === String(existing.studentId));
  if (!prev) {
    await rollbackExternalAdjustments();
    throw new AppError(404, 'Student session evaluation context could not be reconstructed');
  }
  if (prev.blockers.length > 0 || prev.result === 'incomplete') {
    await rollbackExternalAdjustments();
    throw new AppError(409, `Cannot issue corrected version while marks are incomplete: ${prev.blockers.join('; ')}`);
  }

  const nextVersionNum = Number(existing.currentVersion ?? 1) + 1;

  // Create immutable ResultVersion v(n+1)
  let newVersion;
  try {
    newVersion = await ResultVersion.create({
      collegeId,
      examSessionId: existing.examSessionId,
      semesterId: existing.semesterId,
      studentId: existing.studentId,
      semesterResultId: existing._id,
      version: nextVersionNum,
      status: 'computed',
      policyId: pinned.policy._id,
      policyVersion: pinned.version.version,
      attemptType: (existing.attemptType ?? 'regular') as any,
      isCorrection: true,
      correctionReason: input.reason.trim(),
      sgpa: prev.sgpa,
      cgpa: prev.cgpa,
      totalCreditsRegistered: prev.totalCreditsRegistered,
      totalCreditsEarned: prev.totalCreditsEarned,
      backlogs: prev.backlogs,
      result: prev.result,
      promotionStatus: existing.promotionStatus ?? 'pending',
      courses: prev.courses,
      computedBy: actorOid,
      computedByName: actor.userName,
      computedAt: now,
    });
  } catch (err: any) {
    await rollbackExternalAdjustments();
    if (err?.code === 11000) {
      throw new AppError(409, 'Concurrent correction created this result version; retry');
    }
    throw err;
  }

  const activePublishedRvId = existing.publishedVersionId
    ? existing.publishedVersionId
    : (
        await ResultVersion.findOne({ collegeId, semesterResultId: existing._id, status: 'published' })
          .sort({ version: -1 })
          .select('_id')
          .lean()
      )?._id;

  const versionMatch =
    existing.currentVersion !== undefined && existing.currentVersion !== null
      ? { currentVersion: existing.currentVersion }
      : { currentVersion: { $exists: false } };

  // Keep published snapshot fields (sgpa, cgpa, result, publishedAt, publishedBy, publishedVersionId)
  // untouched while v(n+1) undergoes dept_verification -> board_review -> principal_approval -> republication.
  const updatedSr = await SemesterResult.findOneAndUpdate(
    {
      _id: existing._id,
      collegeId,
      status: { $in: [...RESULT_LOCKED_STATUSES] },
      ...versionMatch,
    },
    {
      $set: {
        currentVersion: nextVersionNum,
        latestResultVersionId: newVersion._id,
        status: 'computed',
        correctionCount: Number(existing.correctionCount ?? 0) + 1,
        lastCorrectedAt: now,
        lastCorrectionReason: input.reason.trim(),
        ...(activePublishedRvId ? { publishedVersionId: activePublishedRvId } : {}),
      },
      $unset: {
        deptVerifiedBy: 1,
        deptVerifiedAt: 1,
        boardReviewedBy: 1,
        boardReviewedAt: 1,
        boardDecision: 1,
        approvedBy: 1,
        approvedAt: 1,
        approvalReason: 1,
      },
    },
    { new: true },
  );

  if (!updatedSr) {
    await ResultVersion.deleteOne({ _id: newVersion._id, collegeId });
    await rollbackExternalAdjustments();
    throw new AppError(409, 'Concurrent correction or status change detected on semester result; retry');
  }

  // Mark only unpublished/draft prior version(s) superseded here; any active published version remains
  // published & student-visible until v(n+1) completes approval and publication.
  await ResultVersion.updateMany(
    {
      collegeId,
      semesterResultId: existing._id,
      version: { $lt: nextVersionNum },
      status: { $in: ['approved', 'computed', 'dept_verified', 'board_review'] },
    },
    {
      $set: {
        status: 'superseded',
        supersededByVersionId: newVersion._id,
        supersededAt: now,
      },
    },
  );

  await createAuditLog({
    collegeId,
    entityType: 'ResultVersion',
    entityId: String(newVersion._id),
    entityName: `Result Correction v${nextVersionNum} (${String(existing.studentId).slice(-6)})`,
    action: 'update',
    changes: [
      { field: 'version', displayName: 'Result Version', oldValue: existing.currentVersion ?? 1, newValue: nextVersionNum },
      { field: 'sgpa', displayName: 'SGPA', oldValue: existing.sgpa, newValue: prev.sgpa },
      { field: 'reason', displayName: 'Correction Reason', oldValue: null, newValue: input.reason.trim() },
      ...(override ? [{ field: 'override', displayName: 'Administrator override', oldValue: null, newValue: `${actor.role}: ${override}` }] : []),
    ],
    performedBy: actor.userName,
  });

  return { semesterResult: updatedSr, resultVersion: newVersion };
}

export async function listSessionResults(
  collegeId: string,
  filters: {
    examSessionId?: string;
    semesterId?: string;
    status?: string;
    studentId?: string;
    page?: number;
    limit?: number;
  },
  authScope?: AuthScope,
) {
  const query: Record<string, unknown> = { collegeId };
  if (filters.examSessionId) query.examSessionId = toOid(filters.examSessionId, 'examSessionId');
  if (filters.semesterId) query.semesterId = toOid(filters.semesterId, 'semesterId');
  if (filters.status) query.status = filters.status;

  const selfView = Boolean(authScope && isSelfScoped(authScope));
  if (selfView && authScope) {
    if (filters.studentId) query.studentId = toOid(filters.studentId, 'studentId');
    applyAuthScope(query, authScope, { selfField: 'studentId' });
    delete query.status;
    query.$and = [
      ...((query.$and as unknown[]) ?? []),
      { $or: [{ status: 'published' }, { publishedVersionId: { $exists: true, $ne: null } }] },
    ];
  } else {
    const explicitIds = filters.studentId ? [String(toOid(filters.studentId, 'studentId'))] : undefined;
    const scoped = await scopedStudentIds(collegeId, authScope);
    const effective = intersectStudentIds(explicitIds, scoped);
    if (effective !== undefined) {
      query.studentId = { $in: effective.map((id) => new Types.ObjectId(id)) };
    }
  }

  const page = Math.max(1, Number(filters.page ?? 1));
  const limit = Math.min(200, Math.max(1, Number(filters.limit ?? 50)));
  const [rawItems, total] = await Promise.all([
    SemesterResult.find(query)
      .populate({ path: 'studentId', select: 'rollNumber branchId programmeId personId', populate: { path: 'personId', select: 'name' } })
      .populate('semesterId', 'name number')
      .populate('examSessionId', 'code name examType')
      .populate('latestResultVersionId', 'version status isCorrection correctionReason computedAt approvedAt publishedAt')
      .populate('publishedVersionId', 'version status isCorrection sgpa cgpa totalCreditsRegistered totalCreditsEarned backlogs result computedAt approvedAt publishedAt')
      .sort({ updatedAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    SemesterResult.countDocuments(query),
  ]);

  const items = selfView
    ? rawItems.map((item: any) => {
        const pv = item.publishedVersionId && typeof item.publishedVersionId === 'object' ? item.publishedVersionId : null;
        if (item.status === 'published' || !pv) {
          const { lastCorrectedAt: _lca, lastCorrectionReason: _lcr, ...rest } = item;
          return rest;
        }
        return {
          ...item,
          status: 'published',
          currentVersion: pv.version,
          sgpa: pv.sgpa,
          cgpa: pv.cgpa,
          totalCreditsRegistered: pv.totalCreditsRegistered,
          totalCreditsEarned: pv.totalCreditsEarned,
          backlogs: pv.backlogs,
          result: pv.result,
          latestResultVersionId: pv,
          lastCorrectedAt: undefined,
          lastCorrectionReason: undefined,
        };
      })
    : rawItems;

  return { items, total, page, limit };
}

export async function listResultVersions(
  collegeId: string,
  semesterResultId: string,
  authScope?: AuthScope,
): Promise<{ semesterResult: Record<string, unknown> | null; versions: any[] }> {
  const srId = toOid(semesterResultId, 'semesterResultId');
  const sr = await SemesterResult.findOne({ _id: srId, collegeId }).lean();
  if (!sr) throw new AppError(404, 'Semester result not found');

  await assertStudentVisible(collegeId, String(sr.studentId), authScope);
  const rvQuery: Record<string, unknown> = { collegeId, semesterResultId: srId };
  const selfView = isSelfScoped(authScope);
  if (selfView) {
    if (sr.status !== 'published' && !sr.publishedVersionId) return { semesterResult: null, versions: [] };
    rvQuery.status = 'published';
  }

  const versions = await ResultVersion.find(rvQuery)
    .sort({ version: -1 })
    .lean();
  if (selfView && sr.status !== 'published' && versions[0]) {
    const pv = versions[0];
    return {
      semesterResult: {
        ...sr,
        status: 'published',
        currentVersion: pv.version,
        sgpa: pv.sgpa,
        cgpa: pv.cgpa,
        totalCreditsRegistered: pv.totalCreditsRegistered,
        totalCreditsEarned: pv.totalCreditsEarned,
        backlogs: pv.backlogs,
        result: pv.result,
        latestResultVersionId: pv._id,
        lastCorrectedAt: undefined,
        lastCorrectionReason: undefined,
      },
      versions,
    };
  }
  return { semesterResult: sr, versions };
}

export async function getSessionResultAnalytics(
  collegeId: string,
  examSessionId: string,
  filters: { semesterId?: string } = {},
  authScope?: AuthScope,
) {
  const sessionOid = toOid(examSessionId, 'examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const scoped = await scopedStudentIds(collegeId, authScope);

  const query: Record<string, unknown> = { collegeId, examSessionId: sessionOid };
  if (filters.semesterId) query.semesterId = toOid(filters.semesterId, 'semesterId');
  if (scoped !== undefined) {
    query.studentId = { $in: scoped.map((id) => new Types.ObjectId(id)) };
  }

  const [results, gradeCards] = await Promise.all([
    SemesterResult.find(query)
      .populate({ path: 'studentId', select: 'rollNumber personId', populate: { path: 'personId', select: 'name' } })
      .lean(),
    GradeCard.find({
      collegeId,
      examSessionId: sessionOid,
      ...(filters.semesterId ? { semesterId: toOid(filters.semesterId, 'semesterId') } : {}),
      ...(scoped !== undefined ? { studentId: { $in: scoped.map((id) => new Types.ObjectId(id)) } } : {}),
    })
      .populate('courseId', 'code name credits')
      .lean(),
  ]);

  const totalStudents = results.length;
  const passedCount = results.filter((r) => r.result === 'pass').length;
  const failedCount = results.filter((r) => r.result === 'fail').length;
  const withheldCount = results.filter((r) => r.result === 'withheld').length;
  const passPercent = totalStudents > 0 ? Number(((passedCount / totalStudents) * 100).toFixed(2)) : 0;
  const avgSgpa = totalStudents > 0
    ? Number((results.reduce((s, r) => s + Number(r.sgpa ?? 0), 0) / totalStudents).toFixed(2))
    : 0;

  const statusBreakdown = {
    computed: results.filter((r) => r.status === 'computed').length,
    dept_verified: results.filter((r) => r.status === 'dept_verified').length,
    board_review: results.filter((r) => r.status === 'board_review').length,
    approved: results.filter((r) => r.status === 'approved').length,
    published: results.filter((r) => r.status === 'published').length,
  };

  const sgpaBuckets = [
    { band: '< 5.0', count: 0 },
    { band: '5.0 - 5.99', count: 0 },
    { band: '6.0 - 6.99', count: 0 },
    { band: '7.0 - 7.99', count: 0 },
    { band: '8.0 - 8.99', count: 0 },
    { band: '9.0 - 10.0', count: 0 },
  ];
  for (const r of results) {
    const sgpa = Number(r.sgpa ?? 0);
    if (sgpa < 5) sgpaBuckets[0]!.count++;
    else if (sgpa < 6) sgpaBuckets[1]!.count++;
    else if (sgpa < 7) sgpaBuckets[2]!.count++;
    else if (sgpa < 8) sgpaBuckets[3]!.count++;
    else if (sgpa < 9) sgpaBuckets[4]!.count++;
    else sgpaBuckets[5]!.count++;
  }

  const courseStatsMap = new Map<string, { courseId: string; code: string; name: string; appeared: number; passed: number; failed: number; absent: number; withheld: number; malpractice: number }>();
  for (const gc of gradeCards as any[]) {
    const cid = String(gc.courseId?._id ?? gc.courseId);
    const cur = courseStatsMap.get(cid) ?? {
      courseId: cid,
      code: gc.courseId?.code ?? 'COURSE',
      name: gc.courseId?.name ?? '',
      appeared: 0,
      passed: 0,
      failed: 0,
      absent: 0,
      withheld: 0,
      malpractice: 0,
    };
    cur.appeared++;
    if (gc.result === 'pass') cur.passed++;
    else if (gc.result === 'absent') cur.absent++;
    else if (gc.result === 'withheld') cur.withheld++;
    else if (gc.result === 'malpractice') cur.malpractice++;
    else cur.failed++;
    courseStatsMap.set(cid, cur);
  }

  const topPerformers = [...results]
    .filter((r) => r.result === 'pass')
    .sort((a, b) => Number(b.sgpa ?? 0) - Number(a.sgpa ?? 0))
    .slice(0, 5)
    .map((r: any) => ({
      studentId: String(r.studentId?._id ?? r.studentId),
      rollNumber: r.studentId?.rollNumber,
      name: r.studentId?.personId?.name,
      sgpa: r.sgpa,
      cgpa: r.cgpa,
      totalCreditsEarned: r.totalCreditsEarned,
    }));

  return {
    examSession: { _id: pinned.session._id, code: pinned.session.code, name: pinned.session.name },
    totalStudents,
    passedCount,
    failedCount,
    withheldCount,
    passPercent,
    avgSgpa,
    statusBreakdown,
    sgpaBuckets,
    courseBreakdown: Array.from(courseStatsMap.values()),
    topPerformers,
  };
}
