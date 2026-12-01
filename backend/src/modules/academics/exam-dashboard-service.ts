import { Types } from 'mongoose';
import type { AuthScope } from '../../shared/rbac/types';
import { Semester } from '../../models/academic-structure/Semester';
import { Branch } from '../../models/academic-structure/Branch';
import { Course } from '../../models/academic-ops/Course';
import { Regulation } from '../../models/academic-structure/Regulation';
import { Student } from '../../models/people/Student';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { ExamPolicy, ExamPolicyVersion } from '../../models/academic-ops/ExamPolicy';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { RevaluationRequest } from '../../models/academic-ops/RevaluationRequest';
import { CondonationRequest } from '../../models/academic-ops/CondonationRequest';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { Evaluator } from '../../models/academic-ops/Evaluator';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { SignatureType } from '../../models/academic-ops/SignatureType';

export interface ExamDashboardFilters {
  academicYearId?: string;
  semesterId?: string;
  programmeId?: string;
  departmentId?: string;
  examSessionId?: string;
  examType?: string;
  regulationId?: string;
}

function toOid(id: string): Types.ObjectId {
  return new Types.ObjectId(id);
}

function emptyDashboard(scopedDepartmentIds: string[] | null) {
  return {
    filtersApplied: { scopedDepartmentIds },
    summary: {
      activeExamSessions: 0,
      upcomingExams: 0,
      totalRegistrations: 0,
      eligibleStudents: 0,
      ineligibleStudents: 0,
      pendingEligibilityVerification: 0,
      feeClearedRegistrations: 0,
      feeClearanceRate: null as number | null,
      hallTicketsGenerated: 0,
      hallTicketsIssued: 0,
      pendingMarksEntry: 0,
      pendingMarksVerification: 0,
      pendingResultApproval: 0,
      publishedResults: 0,
      revaluationRequests: 0,
      pendingRevaluations: 0,
    },
    sessionsOverview: [],
    readiness: [
      { key: 'registration', label: 'Registration', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 approved of 0 registrations' },
      { key: 'eligibility', label: 'Eligibility Verification', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 eligible of 0 registrations' },
      { key: 'fee_clearance', label: 'Exam Fee Clearance', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 fee-cleared of 0 registrations' },
      { key: 'timetable', label: 'Timetable Schedules', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 schedules configured' },
      { key: 'hall_tickets', label: 'Hall Tickets', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 issued of 0 eligible registrations' },
      { key: 'evaluation', label: 'Marks & Evaluation', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 validated of 0 external marks' },
      { key: 'results_processing', label: 'Results Publication', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 published of 0 semester results' },
      { key: 'seating_question_papers', label: 'Seating & Question Paper Vault', status: 'unavailable', available: false, completed: 0, total: 0, percent: null, detail: 'Detailed seating & confidential paper workflows unlock in Phase 3 / Phase 4' },
    ],
    upcomingSchedules: [],
    actionItems: [],
  };
}

function stageStatus(completed: number, total: number): 'ready' | 'in_progress' | 'not_started' {
  if (total === 0) return 'not_started';
  if (completed >= total) return 'ready';
  if (completed > 0) return 'in_progress';
  return 'not_started';
}

export async function getExamDashboard(
  collegeId: string,
  filters: ExamDashboardFilters,
  scope?: AuthScope,
) {
  const collegeOid = toOid(collegeId);

  // 1. Resolve effective department scope (HODs restricted to own departmentId)
  let effectiveDeptIds: string[] | null = null;
  if (scope?.departmentOnly) {
    const allowed = scope.departmentId ? [String(scope.departmentId)] : [];
    if (allowed.length === 0) return emptyDashboard([]);
    if (filters.departmentId) {
      if (!allowed.includes(filters.departmentId)) {
        return emptyDashboard([]);
      }
      effectiveDeptIds = [filters.departmentId];
    } else {
      effectiveDeptIds = allowed;
    }
  } else if (filters.departmentId) {
    effectiveDeptIds = [filters.departmentId];
  }

  // 2. Resolve selected ExamSession (if passed) to narrow semester/type filters automatically
  let selectedSession: any = null;
  if (filters.examSessionId) {
    selectedSession = await ExamSession.findOne({ _id: filters.examSessionId, collegeId }).lean();
    if (!selectedSession) return emptyDashboard(effectiveDeptIds);
    if (
      effectiveDeptIds &&
      Array.isArray(selectedSession.departmentIds) &&
      selectedSession.departmentIds.length > 0 &&
      !selectedSession.departmentIds.some((d: any) => effectiveDeptIds!.includes(String(d)))
    ) {
      return emptyDashboard(effectiveDeptIds);
    }
  }

  // 3. Resolve matching Semester IDs if academicYearId or semesterId is specified
  let semesterIdsFilter: Types.ObjectId[] | null = null;
  if (filters.semesterId) {
    semesterIdsFilter = [toOid(filters.semesterId)];
  } else if (filters.academicYearId) {
    const sems = await Semester.find({ collegeId, academicYearId: filters.academicYearId }).select('_id').lean();
    semesterIdsFilter = sems.map((s) => s._id as Types.ObjectId);
    if (semesterIdsFilter.length === 0 && !filters.examSessionId) {
      return emptyDashboard(effectiveDeptIds);
    }
  } else if (selectedSession?.semesterIds?.length) {
    semesterIdsFilter = selectedSession.semesterIds.map((id: any) => toOid(String(id)));
  }

  // 4. Resolve matching Student IDs when programme / department / regulation filters or HOD scope apply
  const studentFilter: Record<string, unknown> = { collegeId: collegeOid };
  let filterByStudents = false;
  if (filters.programmeId) {
    studentFilter.programmeId = toOid(filters.programmeId);
    filterByStudents = true;
  }
  if (effectiveDeptIds) {
    const branchIds = scope?.departmentOnly && scope.branchIds && !filters.departmentId
      ? scope.branchIds.map(toOid)
      : (await Branch.find({ collegeId: collegeOid, departmentId: { $in: effectiveDeptIds.map(toOid) } }).select('_id').lean()).map((b) => b._id as Types.ObjectId);
    studentFilter.branchId = { $in: branchIds };
    filterByStudents = true;
  }
  if (filters.regulationId) {
    studentFilter.regulationId = toOid(filters.regulationId);
    filterByStudents = true;
  }
  const scopedStudents = filterByStudents
    ? await Student.find(studentFilter).select('_id').lean()
    : null;
  const studentIdList = scopedStudents ? scopedStudents.map((s) => s._id as Types.ObjectId) : null;

  // Resolve matching Course IDs when department or regulation filter applies
  const courseFilter: Record<string, unknown> = { collegeId: collegeOid };
  let filterByCourses = false;
  if (effectiveDeptIds) {
    courseFilter.departmentId = { $in: effectiveDeptIds.map(toOid) };
    filterByCourses = true;
  }
  if (filters.regulationId) {
    courseFilter.regulationId = toOid(filters.regulationId);
    filterByCourses = true;
  }
  const scopedCourses = filterByCourses
    ? await Course.find(courseFilter).select('_id').lean()
    : null;
  const courseIdList = scopedCourses ? scopedCourses.map((c) => c._id as Types.ObjectId) : null;

  // Build base queries for records
  const examTypeFilter = filters.examType ?? selectedSession?.examType;
  const coreExamTypes = ['regular', 'supplementary', 'improvement'];

  const sessionQuery: Record<string, unknown> = { collegeId: collegeOid };
  if (filters.examSessionId) sessionQuery._id = toOid(filters.examSessionId);
  if (filters.academicYearId) sessionQuery.academicYearId = toOid(filters.academicYearId);
  if (filters.semesterId) sessionQuery.semesterIds = toOid(filters.semesterId);
  if (filters.programmeId) sessionQuery.programmeIds = toOid(filters.programmeId);
  if (filters.regulationId) sessionQuery.regulationId = toOid(filters.regulationId);
  if (examTypeFilter) sessionQuery.examType = examTypeFilter;
  if (effectiveDeptIds) {
    sessionQuery.$or = [
      { departmentIds: { $size: 0 } },
      { departmentIds: { $in: effectiveDeptIds.map(toOid) } },
    ];
  }

  const recordFilter = (opts: { hasStudent?: boolean; hasCourse?: boolean; hasSemester?: boolean; examTypeField?: string } = {}) => {
    const f: Record<string, unknown> = { collegeId: collegeOid };
    if (filters.examSessionId) {
      f.examSessionId = toOid(filters.examSessionId);
    } else if (opts.hasSemester !== false && semesterIdsFilter) {
      f.semesterId = { $in: semesterIdsFilter };
    }
    if (opts.hasStudent !== false && studentIdList !== null) {
      f.studentId = { $in: studentIdList };
    }
    if (opts.hasCourse && courseIdList !== null) {
      f.courseId = { $in: courseIdList };
    }
    if (opts.examTypeField && examTypeFilter && coreExamTypes.includes(examTypeFilter)) {
      f[opts.examTypeField] = examTypeFilter;
    }
    return f;
  };

  const regFilter = recordFilter({ examTypeField: 'examType' });
  const schedFilter = recordFilter({ hasStudent: false, hasCourse: true, examTypeField: 'examType' });
  const htFilter = recordFilter({ examTypeField: 'examType' });
  const markFilter = recordFilter({ hasCourse: true, examTypeField: 'examType' });
  const resultFilter = recordFilter({});
  const revalFilter = recordFilter({ hasCourse: true, examTypeField: 'examType' });
  const condonationFilter = recordFilter({});

  const now = new Date();

  const [
    activeExamSessions,
    allMatchingSessions,
    upcomingExamsCount,
    totalSchedulesCount,
    upcomingSchedules,
    totalRegistrations,
    approvedRegistrations,
    eligibleStudents,
    ineligibleStudents,
    feeClearedRegistrations,
    pendingRegCondonation,
    hallTicketsGenerated,
    hallTicketsIssued,
    enteredMarksCount,
    validatedMarksCount,
    pendingResultApproval,
    publishedResults,
    totalResults,
    revaluationRequests,
    pendingRevaluations,
    roomCount,
    evaluatorCount,
    gradeTemplateCount,
    signatureCount,
    regulations,
    activePolicies,
    draftPoliciesWithIncompleteGrading,
    unlinkedCounts,
  ] = await Promise.all([
    ExamSession.countDocuments({
      ...sessionQuery,
      status: { $in: ['registration_open', 'registration_closed', 'active'] },
    }),
    ExamSession.find(sessionQuery)
      .sort({ examStartDate: -1, createdAt: -1 })
      .limit(10)
      .populate('academicYearId', 'code label')
      .populate('semesterIds', 'number year status')
      .populate('regulationId', 'code name')
      .lean(),
    ExamSchedule.countDocuments({ ...schedFilter, status: 'scheduled', date: { $gte: now } }),
    ExamSchedule.countDocuments(schedFilter),
    ExamSchedule.find({ ...schedFilter, status: 'scheduled' })
      .sort({ date: 1 })
      .limit(8)
      .populate('courseId', 'code name')
      .populate('semesterId', 'number year')
      .lean(),
    ExamRegistration.countDocuments(regFilter),
    ExamRegistration.countDocuments({ ...regFilter, status: { $in: ['approved', 'appeared'] } }),
    ExamRegistration.countDocuments({ ...regFilter, isEligible: true, status: { $ne: 'rejected' } }),
    ExamRegistration.countDocuments({ ...regFilter, isEligible: false }),
    ExamRegistration.countDocuments({ ...regFilter, feeClearanceStatus: 'cleared' }),
    ExamRegistration.countDocuments({
      ...regFilter,
      $or: [{ attendanceClearance: false }, { feeClearanceStatus: 'pending' }],
    }),
    HallTicket.countDocuments(htFilter),
    HallTicket.countDocuments({ ...htFilter, status: 'issued' }),
    ExternalMark.countDocuments(markFilter),
    ExternalMark.countDocuments({ ...markFilter, validatedAt: { $ne: null } }),
    SemesterResult.countDocuments({ ...resultFilter, status: { $in: ['computed', 'board_review'] } }),
    SemesterResult.countDocuments({ ...resultFilter, status: 'published' }),
    SemesterResult.countDocuments(resultFilter),
    RevaluationRequest.countDocuments(revalFilter),
    RevaluationRequest.countDocuments({
      ...revalFilter,
      status: { $in: ['submitted', 'forwarded_to_university', 'under_review'] },
    }),
    ExamRoom.countDocuments({ collegeId: collegeOid, status: 'active' }),
    Evaluator.countDocuments({ collegeId: collegeOid, status: 'active' }),
    GradeTemplate.countDocuments({ collegeId: collegeOid, status: 'active' }),
    SignatureType.countDocuments({ collegeId: collegeOid }),
    Regulation.find({ collegeId: collegeOid }).select('code name gradingScale passingCriteria').lean(),
    ExamPolicy.find({ collegeId: collegeOid, status: 'active' }).select('regulationId examType name code').lean(),
    ExamPolicyVersion.countDocuments({ collegeId: collegeOid, isIncompleteGrading: true }),
    Promise.all([
      ExamSchedule.countDocuments({ collegeId: collegeOid, examSessionId: { $exists: false } }),
      ExamRegistration.countDocuments({ collegeId: collegeOid, examSessionId: { $exists: false } }),
      ExternalMark.countDocuments({ collegeId: collegeOid, examSessionId: { $exists: false } }),
      SemesterResult.countDocuments({ collegeId: collegeOid, examSessionId: { $exists: false } }),
    ]),
  ]);

  const condonationPending = await CondonationRequest.countDocuments({
    ...condonationFilter,
    status: { $in: ['submitted', 'under_review'] },
  });

  // Per-session live metrics for overview table
  const sessionIds = allMatchingSessions.map((s) => s._id);
  const [sessRegAgg, sessHtAgg, sessSchedAgg, sessPubAgg] = sessionIds.length
    ? await Promise.all([
        ExamRegistration.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds } } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        HallTicket.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, status: 'issued' } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        ExamSchedule.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds } } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        SemesterResult.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, status: 'published' } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
      ])
    : [[], [], [], []];

  const countMap = (rows: any[]) => new Map<string, number>(rows.map((r) => [String(r._id), r.count]));
  const sRegMap = countMap(sessRegAgg);
  const sHtMap = countMap(sessHtAgg);
  const sSchedMap = countMap(sessSchedAgg);
  const sPubMap = countMap(sessPubAgg);

  const sessionsOverview = allMatchingSessions.map((s: any) => {
    const id = String(s._id);
    return {
      _id: s._id,
      code: s.code,
      name: s.name,
      examType: s.examType,
      status: s.status,
      academicYear: s.academicYearId,
      semesters: s.semesterIds,
      regulation: s.regulationId,
      registrationOpenAt: s.registrationOpenAt,
      registrationCloseAt: s.registrationCloseAt,
      examStartDate: s.examStartDate,
      examEndDate: s.examEndDate,
      registrationCount: sRegMap.get(id) ?? 0,
      hallTicketsIssued: sHtMap.get(id) ?? 0,
      scheduleCount: sSchedMap.get(id) ?? 0,
      publishedResultCount: sPubMap.get(id) ?? 0,
    };
  });

  const pendingMarksEntry = Math.max(0, totalRegistrations - enteredMarksCount);
  const pendingMarksVerification = Math.max(0, enteredMarksCount - validatedMarksCount);
  const feeClearanceRate = totalRegistrations > 0 ? Math.round((feeClearedRegistrations / totalRegistrations) * 100) : null;

  const pct = (completed: number, total: number) => (total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0);

  const readiness = [
    {
      key: 'registration',
      label: 'Registration',
      status: stageStatus(approvedRegistrations, totalRegistrations),
      available: true,
      completed: approvedRegistrations,
      total: totalRegistrations,
      percent: pct(approvedRegistrations, totalRegistrations),
      detail: `${approvedRegistrations} approved/appeared of ${totalRegistrations} registrations`,
    },
    {
      key: 'eligibility',
      label: 'Eligibility Verification',
      status: stageStatus(eligibleStudents, totalRegistrations),
      available: true,
      completed: eligibleStudents,
      total: totalRegistrations,
      percent: pct(eligibleStudents, totalRegistrations),
      detail: `${eligibleStudents} eligible (${ineligibleStudents} ineligible, ${pendingRegCondonation + condonationPending} pending checks)`,
    },
    {
      key: 'fee_clearance',
      label: 'Exam Fee Clearance',
      status: stageStatus(feeClearedRegistrations, totalRegistrations),
      available: true,
      completed: feeClearedRegistrations,
      total: totalRegistrations,
      percent: pct(feeClearedRegistrations, totalRegistrations),
      detail: `${feeClearedRegistrations} cleared of ${totalRegistrations} registrations`,
    },
    {
      key: 'timetable',
      label: 'Timetable Schedules',
      status: totalSchedulesCount > 0 ? 'ready' : 'not_started',
      available: true,
      completed: totalSchedulesCount,
      total: totalSchedulesCount,
      percent: totalSchedulesCount > 0 ? 100 : 0,
      detail: `${totalSchedulesCount} scheduled exam papers (${upcomingExamsCount} future)`,
    },
    {
      key: 'hall_tickets',
      label: 'Hall Tickets',
      status: stageStatus(hallTicketsIssued, eligibleStudents),
      available: true,
      completed: hallTicketsIssued,
      total: eligibleStudents,
      percent: pct(hallTicketsIssued, eligibleStudents),
      detail: `${hallTicketsIssued} issued of ${eligibleStudents} eligible registrations`,
    },
    {
      key: 'evaluation',
      label: 'Marks & Evaluation',
      status: stageStatus(validatedMarksCount, enteredMarksCount),
      available: true,
      completed: validatedMarksCount,
      total: enteredMarksCount,
      percent: pct(validatedMarksCount, enteredMarksCount),
      detail: `${validatedMarksCount} validated of ${enteredMarksCount} external mark entries`,
    },
    {
      key: 'results_processing',
      label: 'Results Publication',
      status: stageStatus(publishedResults, totalResults),
      available: true,
      completed: publishedResults,
      total: totalResults,
      percent: pct(publishedResults, totalResults),
      detail: `${publishedResults} published of ${totalResults} semester results`,
    },
    {
      key: 'seating_question_papers',
      label: 'Seating & Question Paper Vault',
      status: 'unavailable' as const,
      available: false,
      completed: 0,
      total: 0,
      percent: null,
      detail: 'Detailed automatic seating & confidential question paper storage workflows are scheduled for Phase 3 & Phase 4',
    },
  ];

  // Build real actionable items linking strictly to existing Phase 1 / existing working routes
  const actionItems: Array<{
    id: string;
    severity: 'warning' | 'info' | 'action';
    title: string;
    detail: string;
    to?: string;
    ctaLabel?: string;
  }> = [];

  if (gradeTemplateCount === 0) {
    actionItems.push({
      id: 'missing-grade-templates',
      severity: 'warning',
      title: 'No active Grade Templates configured',
      detail: 'Define percentage or marks grade bands before publishing examination policies.',
      to: '/exams/configuration/grade-templates',
      ctaLabel: 'Configure Grade Templates',
    });
  }

  const activeRegPolicySet = new Set(activePolicies.map((p) => String(p.regulationId ?? '')));
  for (const reg of regulations) {
    const hasRegScale = Array.isArray(reg.gradingScale) && reg.gradingScale.length > 0 && !!reg.passingCriteria;
    const hasActivePolicy = activeRegPolicySet.has(String(reg._id));
    if (!hasRegScale && !hasActivePolicy) {
      actionItems.push({
        id: `reg-missing-policy-${reg._id}`,
        severity: 'warning',
        title: `Regulation ${reg.code} lacks grading rules`,
        detail: `${reg.name} has no grading scale or active Exam Policy. Official result computation requires a published policy.`,
        to: '/exams/policies',
        ctaLabel: 'Create Exam Policy',
      });
    }
  }

  if (draftPoliciesWithIncompleteGrading > 0) {
    actionItems.push({
      id: 'incomplete-policy-drafts',
      severity: 'warning',
      title: `${draftPoliciesWithIncompleteGrading} policy version(s) have incomplete grading configuration`,
      detail: 'Assign a complete Grade Template before publishing these policy versions.',
      to: '/exams/policies',
      ctaLabel: 'Review Policies',
    });
  }

  const sessionsMissingPolicy = allMatchingSessions.filter((s: any) => !s.examPolicyId && s.status !== 'archived');
  if (sessionsMissingPolicy.length > 0) {
    actionItems.push({
      id: 'sessions-missing-policy',
      severity: 'action',
      title: `${sessionsMissingPolicy.length} examination session(s) have no linked policy`,
      detail: 'Assign an active Examination Policy to draft sessions before opening registration.',
      to: '/exams/sessions',
      ctaLabel: 'Manage Sessions',
    });
  }

  if (roomCount === 0 || evaluatorCount === 0 || signatureCount === 0) {
    const missing = [
      roomCount === 0 ? 'Exam Rooms' : null,
      evaluatorCount === 0 ? 'Evaluators' : null,
      signatureCount === 0 ? 'Signature Versions' : null,
    ].filter(Boolean);
    actionItems.push({
      id: 'incomplete-exam-config',
      severity: 'action',
      title: `Examination configuration incomplete (${missing.join(', ')})`,
      detail: 'Complete foundational configuration entities so future scheduling and certificate workflows have master data.',
      to: '/exams/configuration',
      ctaLabel: 'Open Configuration',
    });
  }

  const totalUnlinked = unlinkedCounts.reduce((a, b) => a + b, 0);
  if (totalUnlinked > 0) {
    actionItems.push({
      id: 'legacy-unlinked-records',
      severity: 'info',
      title: `${totalUnlinked} legacy exam record(s) not linked to an ExamSession`,
      detail: 'Run the backward-compatible legacy session backfill migration (`migrate-exam-sessions.ts`) to link legacy rows.',
    });
  }

  const soonDeadlineSessions = allMatchingSessions.filter((s: any) => {
    if (s.status !== 'registration_open') return false;
    const daysLeft = (new Date(s.registrationCloseAt).getTime() - now.getTime()) / 86_400_000;
    return daysLeft >= 0 && daysLeft <= 7;
  });
  if (soonDeadlineSessions.length > 0) {
    actionItems.push({
      id: 'upcoming-reg-deadlines',
      severity: 'info',
      title: `${soonDeadlineSessions.length} session registration window(s) closing within 7 days`,
      detail: soonDeadlineSessions.map((s: any) => `${s.code} (${s.name})`).join(', '),
      to: '/exams/sessions',
      ctaLabel: 'View Sessions',
    });
  }

  return {
    filtersApplied: { ...filters, scopedDepartmentIds: effectiveDeptIds },
    summary: {
      activeExamSessions,
      upcomingExams: upcomingExamsCount,
      totalRegistrations,
      eligibleStudents,
      ineligibleStudents,
      pendingEligibilityVerification: pendingRegCondonation + condonationPending,
      feeClearedRegistrations,
      feeClearanceRate,
      hallTicketsGenerated,
      hallTicketsIssued,
      pendingMarksEntry,
      pendingMarksVerification,
      pendingResultApproval,
      publishedResults,
      revaluationRequests,
      pendingRevaluations,
    },
    sessionsOverview,
    readiness,
    upcomingSchedules,
    actionItems,
  };
}
