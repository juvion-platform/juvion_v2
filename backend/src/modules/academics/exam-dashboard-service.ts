import { paidPaiseByInvoice, toPaise } from './exam-payment-evidence';
import { Types } from 'mongoose';
import type { AuthScope } from '../../shared/rbac/types';
import { Semester } from '../../models/academic-structure/Semester';
import { Branch } from '../../models/academic-structure/Branch';
import { Course } from '../../models/academic-ops/Course';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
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
import { ExamNotification } from '../../models/academic-ops/ExamNotification';
import { Invoice } from '../../models/finance/Invoice';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { Evaluator } from '../../models/academic-ops/Evaluator';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { SignatureType } from '../../models/academic-ops/SignatureType';
import { ExamCentreAllocation } from '../../models/academic-ops/ExamCentreAllocation';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { InvigilationRoster } from '../../models/academic-ops/InvigilationRoster';
import { ExamAttendance } from '../../models/academic-ops/ExamAttendance';
import { ExamIncident } from '../../models/academic-ops/ExamIncident';
import { ExamBooklet } from '../../models/academic-ops/ExamBooklet';
import { ExamAccommodation } from '../../models/academic-ops/ExamAccommodation';
import { QuestionPaper } from '../../models/academic-ops/QuestionPaper';
import { ExamScript } from '../../models/academic-ops/ExamScript';
import { EvaluatorAllocation } from '../../models/academic-ops/EvaluatorAllocation';
import { ResultVersion } from '../../models/academic-ops/ResultVersion';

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
      totalSessions: 0,
      upcomingExams: 0,
      registeredStudents: 0,
      totalRegistrations: 0,
      activeRegistrations: 0,
      eligibleStudents: 0,
      ineligibleStudents: 0,
      eligibleRegistrations: 0,
      ineligibleRegistrations: 0,
      pendingEligibilityVerification: 0,
      feeClearedRegistrations: 0,
      feeClearanceRate: null as number | null,
      hallTicketsGenerated: 0,
      hallTicketsIssued: 0,
      hallTicketDenominator: 0,
      expectedMarksCount: 0,
      enteredMarksCount: 0,
      validatedMarksCount: 0,
      pendingMarksEntry: 0,
      pendingMarksVerification: 0,
      pendingResultApproval: 0,
      publishedResults: 0,
      revaluationRequests: 0,
      pendingRevaluations: 0,
      notificationCount: 0,
      publishedNotifications: 0,
      draftNotifications: 0,
      condonationSubmitted: 0,
      condonationApproved: 0,
      condonationRejected: 0,
      publishedSchedulesCount: 0,
      draftSchedulesCount: 0,
      examFeeTotalBilled: 0,
      examFeeTotalCollected: 0,
      examFeeTotalOutstanding: 0,
      allocatedRoomsCount: 0,
      publishedSeatingCount: 0,
      publishedRostersCount: 0,
      finalizedAttendanceCount: 0,
      openIncidentsCount: 0,
      reconciledBookletsCount: 0,
      unreconciledBookletsCount: 0,
      approvedAccommodationsCount: 0,
      questionPapersCount: 0,
      questionPapersApprovedOrReleasedCount: 0,
      questionPapersReleasedCount: 0,
      anonymousScriptsCount: 0,
      assignedScriptsCount: 0,
      lockedMarksCount: 0,
      evaluatorAllocationsCount: 0,
    },
    sessionsOverview: [],
    readiness: [
      { key: 'registration', label: 'Registration', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 approved of 0 registrations' },
      { key: 'eligibility', label: 'Eligibility Verification', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 eligible of 0 registrations' },
      { key: 'fee_clearance', label: 'Exam Fee Clearance', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 fee-cleared of 0 registrations' },
      { key: 'notifications', label: 'Exam Notifications', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 published of 0 notifications' },
      { key: 'timetable', label: 'Timetable Schedules', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 published of 0 schedules' },
      { key: 'hall_tickets', label: 'Hall Tickets', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 issued of 0 eligible registrations' },
      { key: 'evaluation', label: 'Marks & Evaluation', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 validated of 0 external marks' },
      { key: 'results_processing', label: 'Results Publication', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 published of 0 semester results' },
      { key: 'seating_invigilation', label: 'Centres, Seating & Invigilation', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 room(s) allocated · 0 seating finalized' },
      { key: 'exam_day_operations', label: 'Attendance, Incidents & Booklets', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 attendance finalized · 0 booklets reconciled' },
      { key: 'question_papers', label: 'Question Paper Vault', status: 'not_started', available: true, completed: 0, total: 0, percent: 0, detail: '0 approved/released of 0 question papers' },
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
  const notifFilter: Record<string, unknown> = { collegeId: collegeOid };
  if (filters.examSessionId) notifFilter.examSessionId = toOid(filters.examSessionId);
  if (effectiveDeptIds) {
    notifFilter['targetCriteria.departmentIds'] = { $in: effectiveDeptIds.map(toOid) };
  }
  const examInvoiceFilter: Record<string, unknown> = {
    collegeId: collegeOid,
    type: 'fee',
    status: { $nin: ['initializing', 'draft', 'cancelled', 'written_off'] },
    $or: [{ examSessionId: { $exists: true, $ne: null } }, { examType: { $in: coreExamTypes } }],
  };
  if (filters.examSessionId) examInvoiceFilter.examSessionId = toOid(filters.examSessionId);
  if (studentIdList !== null) examInvoiceFilter.studentId = { $in: studentIdList };

  const now = new Date();
  const sessionIdObj = filters.examSessionId && Types.ObjectId.isValid(filters.examSessionId)
    ? toOid(filters.examSessionId)
    : null;

  const [scopedSchedRows, scopedSessRows] = await Promise.all([
    ExamSchedule.find({ ...schedFilter, status: { $ne: 'cancelled' } }).select('_id').lean(),
    sessionIdObj
      ? Promise.resolve([{ _id: sessionIdObj }])
      : ExamSession.find(sessionQuery).select('_id').lean(),
  ]);
  const scopedSchedIds = scopedSchedRows.map((s) => s._id);
  const scopedSessionIds = scopedSessRows.map((s) => s._id);
  const opsScheduleFilter = { examScheduleId: { $in: scopedSchedIds } };
  const opsSessionFilter = { examSessionId: { $in: scopedSessionIds } };

  const [
    activeExamSessions,
    totalSessions,
    allMatchingSessions,
    upcomingExamsCount,
    totalSchedulesCount,
    publishedSchedulesCount,
    draftSchedulesCount,
    upcomingSchedules,
    regRows,
    hallTicketsGenerated,
    hallTicketsIssued,
    enteredMarkRows,
    pendingResultApproval,
    publishedResults,
    totalResults,
    revaluationRequests,
    pendingRevaluations,
    notificationRows,
    condonationRows,
    examInvoices,
    roomCount,
    evaluatorCount,
    gradeTemplateCount,
    signatureCount,
    regulations,
    activePolicies,
    draftPoliciesWithIncompleteGrading,
    unlinkedCounts,
    allocatedRoomsCount,
    publishedSeatingCount,
    publishedRostersCount,
    finalizedAttendanceCount,
    openIncidentsCount,
    reconciledBookletsCount,
    unreconciledBookletsCount,
    approvedAccommodationsCount,
    qpDocs,
    anonymousScriptsCount,
    assignedScriptsCount,
    lockedMarksCount,
    evaluatorAllocationsCount,
    resultVersionsCount,
  ] = await Promise.all([
    ExamSession.countDocuments({
      ...sessionQuery,
      status: { $in: ['registration_open', 'registration_closed', 'active'] },
    }),
    ExamSession.countDocuments(sessionQuery),
    ExamSession.find(sessionQuery)
      .sort({ examStartDate: -1, createdAt: -1 })
      .limit(10)
      .populate('academicYearId', 'code label')
      .populate('semesterIds', 'number year status')
      .populate('regulationId', 'code name')
      .lean(),
    ExamSchedule.countDocuments({ ...schedFilter, status: 'scheduled', date: { $gte: now } }),
    ExamSchedule.countDocuments({ ...schedFilter, status: { $ne: 'cancelled' } }),
    ExamSchedule.countDocuments({ ...schedFilter, status: 'scheduled' }),
    ExamSchedule.countDocuments({ ...schedFilter, status: { $in: ['draft', 'approved'] } }),
    ExamSchedule.find({ ...schedFilter, status: 'scheduled' })
      .sort({ date: 1 })
      .limit(8)
      .populate('courseId', 'code name')
      .populate('semesterId', 'number year')
      .lean(),
    ExamRegistration.find({ ...regFilter, status: { $ne: 'cancelled' } })
      .select('studentId courseOfferingId semesterId examType isEligible status feeClearanceStatus attendanceClearance eligibilityStatus')
      .lean(),
    HallTicket.countDocuments(htFilter),
    HallTicket.countDocuments({ ...htFilter, status: 'issued' }),
    ExternalMark.find(markFilter)
      .select('studentId courseId semesterId examType validatedAt')
      .lean(),
    SemesterResult.countDocuments({ ...resultFilter, status: { $in: ['computed', 'dept_verified', 'board_review', 'approved'] } }),
    SemesterResult.countDocuments({ ...resultFilter, status: 'published' }),
    SemesterResult.countDocuments(resultFilter),
    RevaluationRequest.countDocuments(revalFilter),
    RevaluationRequest.countDocuments({
      ...revalFilter,
      status: { $in: ['submitted', 'forwarded_to_university', 'under_review'] },
    }),
    ExamNotification.find(notifFilter).select('status').lean(),
    CondonationRequest.find(condonationFilter).select('status').lean(),
    Invoice.find(examInvoiceFilter).select('studentId totalAmount netPayable status').lean(),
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
    ExamCentreAllocation.countDocuments({ collegeId: collegeOid, ...opsSessionFilter, status: 'allocated' }),
    SeatingPlan.countDocuments({ collegeId: collegeOid, ...opsScheduleFilter, status: 'published' }),
    InvigilationRoster.countDocuments({ collegeId: collegeOid, ...opsScheduleFilter, status: 'published' }),
    ExamAttendance.countDocuments({ collegeId: collegeOid, ...opsScheduleFilter, finalized: true }),
    ExamIncident.countDocuments({
      collegeId: collegeOid,
      ...opsScheduleFilter,
      ...(studentIdList !== null ? { studentId: { $in: studentIdList } } : {}),
      status: { $in: ['reported', 'under_review'] },
    }),
    ExamBooklet.countDocuments({ collegeId: collegeOid, ...opsScheduleFilter, reconciled: true }),
    ExamBooklet.countDocuments({ collegeId: collegeOid, ...opsScheduleFilter, reconciled: false }),
    ExamAccommodation.countDocuments({
      collegeId: collegeOid,
      ...opsSessionFilter,
      ...(studentIdList !== null ? { studentId: { $in: studentIdList } } : {}),
      status: 'approved',
    }),
    QuestionPaper.find({ collegeId: collegeOid, ...opsSessionFilter }).select('status isSelectedRelease').lean(),
    ExamScript.countDocuments({ collegeId: collegeOid, ...opsSessionFilter }),
    ExamScript.countDocuments({ collegeId: collegeOid, ...opsSessionFilter, assignedEvaluatorId: { $exists: true } }),
    ExternalMark.countDocuments({ ...markFilter, locked: true }),
    EvaluatorAllocation.countDocuments({ collegeId: collegeOid, ...opsSessionFilter, status: { $ne: 'revoked' } }),
    ResultVersion.countDocuments({ ...resultFilter }),
  ]);

  const questionPapersCount = qpDocs.length;
  const questionPapersApprovedOrReleasedCount = qpDocs.filter((q) => ['approved', 'released'].includes(q.status)).length;
  const questionPapersReleasedCount = qpDocs.filter((q) => q.status === 'released').length;

  const totalRegistrations = regRows.length;
  const activeRegRows = regRows.filter((r) => r.status !== 'rejected');
  const activeRegistrations = activeRegRows.length;
  const approvedRegistrations = regRows.filter((r) => r.status === 'approved' || r.status === 'appeared').length;

  const registeredStudentSet = new Set(activeRegRows.map((r) => String(r.studentId)));
  const eligibleRegRows = activeRegRows.filter((r) => r.isEligible);
  const ineligibleRegRows = regRows.filter((r) => !r.isEligible);

  const ineligibleStudentSet = new Set(ineligibleRegRows.map((r) => String(r.studentId)));
  const eligibleStudentSet = new Set(
    eligibleRegRows.map((r) => String(r.studentId)).filter((sid) => !ineligibleStudentSet.has(sid)),
  );

  const eligibleRegistrations = eligibleRegRows.length;
  const ineligibleRegistrations = ineligibleRegRows.length;
  const registeredStudents = registeredStudentSet.size;
  const eligibleStudents = eligibleStudentSet.size;
  const ineligibleStudents = ineligibleStudentSet.size;

  const feeClearedRegistrations = activeRegRows.filter((r) => r.feeClearanceStatus === 'cleared').length;
  const pendingRegCondonation = activeRegRows.filter(
    (r) => r.attendanceClearance === false || r.feeClearanceStatus === 'pending',
  ).length;

  const eligibleHallTicketKeys = new Set(eligibleRegRows.map((r) => `${String(r.studentId)}|${String(r.semesterId)}`));
  const hallTicketDenominator = Math.max(eligibleHallTicketKeys.size, hallTicketsGenerated);

  const eligibleOfferingIds = Array.from(new Set(eligibleRegRows.map((r) => String(r.courseOfferingId)).filter(Boolean)));
  const offerings = eligibleOfferingIds.length
    ? await CourseOffering.find({ _id: { $in: eligibleOfferingIds }, collegeId: collegeOid })
        .select('_id courseId')
        .lean()
    : [];
  const offeringCourseMap = new Map<string, string>(offerings.map((o) => [String(o._id), String(o.courseId)]));
  const allowedCourseSet = courseIdList ? new Set(courseIdList.map((c) => String(c))) : null;

  const enteredKeySet = new Set(
    enteredMarkRows.map((m) => `${String(m.studentId)}|${String(m.courseId)}|${String(m.semesterId)}|${m.examType}`),
  );
  let expectedMarksCount = 0;
  let pendingMarksEntry = 0;
  for (const reg of eligibleRegRows) {
    const courseIdStr = offeringCourseMap.get(String(reg.courseOfferingId));
    if (allowedCourseSet && (!courseIdStr || !allowedCourseSet.has(courseIdStr))) {
      continue;
    }
    expectedMarksCount += 1;
    if (!courseIdStr) {
      pendingMarksEntry += 1;
      continue;
    }
    const key = `${String(reg.studentId)}|${courseIdStr}|${String(reg.semesterId)}|${reg.examType}`;
    if (!enteredKeySet.has(key)) {
      pendingMarksEntry += 1;
    }
  }

  const enteredMarksCount = enteredMarkRows.length;
  const validatedMarksCount = enteredMarkRows.filter((m) => Boolean(m.validatedAt)).length;
  const pendingMarksVerification = Math.max(0, enteredMarksCount - validatedMarksCount);

  const condonationPending = condonationRows.filter((c) => ['submitted', 'under_review'].includes(c.status)).length;
  const condonationApproved = condonationRows.filter((c) => c.status === 'approved').length;
  const condonationRejected = condonationRows.filter((c) => c.status === 'rejected').length;

  const notificationCount = notificationRows.length;
  const publishedNotifications = notificationRows.filter((n) => n.status === 'published').length;
  const draftNotifications = notificationRows.filter((n) => n.status === 'draft').length;

  const paidByInvoice = await paidPaiseByInvoice(collegeId, examInvoices);
  const examFeeTotalBilled = examInvoices.reduce((sum, inv) => sum + toPaise(inv.netPayable ?? inv.totalAmount), 0) / 100;
  const examFeeTotalCollected = examInvoices.reduce((sum, inv) => sum + (paidByInvoice.get(String(inv._id)) ?? 0), 0) / 100;
  const examFeeTotalOutstanding = examInvoices.reduce((sum, inv) => sum + Math.max(0,
    toPaise(inv.netPayable ?? inv.totalAmount) - (paidByInvoice.get(String(inv._id)) ?? 0)), 0) / 100;

  // Per-session live metrics for overview table (respecting student / course scope when narrowed)
  const sessionIds = allMatchingSessions.map((s) => s._id);
  const sessStudentClause = studentIdList !== null ? { studentId: { $in: studentIdList } } : {};
  const sessCourseClause = courseIdList !== null ? { courseId: { $in: courseIdList } } : {};
  const [sessRegAgg, sessHtAgg, sessSchedAgg, sessPubAgg] = sessionIds.length
    ? await Promise.all([
        ExamRegistration.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, ...sessStudentClause } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        HallTicket.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, status: 'issued', ...sessStudentClause } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        ExamSchedule.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, ...sessCourseClause } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        SemesterResult.aggregate([
          { $match: { collegeId: collegeOid, examSessionId: { $in: sessionIds }, status: 'published', ...sessStudentClause } },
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

  const feeClearanceRate = activeRegistrations > 0 ? Math.round((feeClearedRegistrations / activeRegistrations) * 100) : null;

  const pct = (completed: number, total: number) => (total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0);

  const readiness = [
    {
      key: 'registration',
      label: 'Registration',
      status: stageStatus(approvedRegistrations, activeRegistrations),
      available: true,
      completed: approvedRegistrations,
      total: activeRegistrations,
      percent: pct(approvedRegistrations, activeRegistrations),
      detail: `${approvedRegistrations} approved/appeared of ${activeRegistrations} active records (${registeredStudents} unique students)`,
    },
    {
      key: 'eligibility',
      label: 'Eligibility Verification',
      status: stageStatus(eligibleRegistrations, totalRegistrations),
      available: true,
      completed: eligibleRegistrations,
      total: totalRegistrations,
      percent: pct(eligibleRegistrations, totalRegistrations),
      detail: `${eligibleStudents} eligible / ${ineligibleStudents} ineligible students (${pendingRegCondonation + condonationPending} pending checks)`,
    },
    {
      key: 'fee_clearance',
      label: 'Exam Fee Clearance',
      status: stageStatus(feeClearedRegistrations, activeRegistrations),
      available: true,
      completed: feeClearedRegistrations,
      total: activeRegistrations,
      percent: pct(feeClearedRegistrations, activeRegistrations),
      detail: `${feeClearedRegistrations} cleared of ${activeRegistrations} active records (₹${examFeeTotalCollected.toLocaleString('en-IN')} / ₹${examFeeTotalBilled.toLocaleString('en-IN')})`,
    },
    {
      key: 'notifications',
      label: 'Exam Notifications',
      status: stageStatus(publishedNotifications, notificationCount),
      available: true,
      completed: publishedNotifications,
      total: notificationCount,
      percent: pct(publishedNotifications, notificationCount),
      detail: `${publishedNotifications} published to Juvi of ${notificationCount} notification(s)`,
    },
    {
      key: 'timetable',
      label: 'Timetable Schedules',
      status: stageStatus(publishedSchedulesCount, totalSchedulesCount),
      available: true,
      completed: publishedSchedulesCount,
      total: totalSchedulesCount,
      percent: pct(publishedSchedulesCount, totalSchedulesCount),
      detail: `${publishedSchedulesCount} published (${draftSchedulesCount} draft/approved) exam papers (${upcomingExamsCount} future)`,
    },
    {
      key: 'hall_tickets',
      label: 'Hall Tickets',
      status: stageStatus(hallTicketsIssued, hallTicketDenominator),
      available: true,
      completed: hallTicketsIssued,
      total: hallTicketDenominator,
      percent: pct(hallTicketsIssued, hallTicketDenominator),
      detail: `${hallTicketsIssued} issued (${hallTicketsGenerated} generated) of ${hallTicketDenominator} eligible student-semesters`,
    },
    {
      key: 'evaluation',
      label: 'Marks & Evaluation',
      status: stageStatus(validatedMarksCount, Math.max(enteredMarksCount, expectedMarksCount)),
      available: true,
      completed: validatedMarksCount,
      total: Math.max(enteredMarksCount, expectedMarksCount),
      percent: pct(validatedMarksCount, Math.max(enteredMarksCount, expectedMarksCount)),
      detail: `${validatedMarksCount} verified of ${enteredMarksCount} entered marks (${pendingMarksEntry} awaiting entry)`,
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
      key: 'seating_invigilation',
      label: 'Centres, Seating & Invigilation',
      status: stageStatus(publishedSeatingCount, totalSchedulesCount),
      available: true,
      completed: publishedSeatingCount,
      total: totalSchedulesCount,
      percent: pct(publishedSeatingCount, totalSchedulesCount),
      detail: `${allocatedRoomsCount} room(s) allocated · ${publishedSeatingCount} seating plan(s) finalized · ${publishedRostersCount} invigilation roster(s) published`,
    },
    {
      key: 'exam_day_operations',
      label: 'Attendance, Incidents & Booklets',
      status: stageStatus(finalizedAttendanceCount, totalSchedulesCount),
      available: true,
      completed: finalizedAttendanceCount,
      total: totalSchedulesCount,
      percent: pct(finalizedAttendanceCount, totalSchedulesCount),
      detail: `${finalizedAttendanceCount} attendance sheet(s) finalized · ${reconciledBookletsCount}/${reconciledBookletsCount + unreconciledBookletsCount} booklet bundles reconciled · ${openIncidentsCount} open incident(s)`,
    },
    {
      key: 'question_papers',
      label: 'Question Paper Vault',
      status: stageStatus(questionPapersApprovedOrReleasedCount, questionPapersCount),
      available: true,
      completed: questionPapersApprovedOrReleasedCount,
      total: questionPapersCount,
      percent: pct(questionPapersApprovedOrReleasedCount, questionPapersCount),
      detail: `${questionPapersApprovedOrReleasedCount} approved/released (${questionPapersReleasedCount} live) of ${questionPapersCount} question paper(s)`,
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
      totalSessions,
      upcomingExams: upcomingExamsCount,
      registeredStudents,
      totalRegistrations,
      activeRegistrations,
      eligibleStudents,
      ineligibleStudents,
      eligibleRegistrations,
      ineligibleRegistrations,
      pendingEligibilityVerification: pendingRegCondonation + condonationPending,
      feeClearedRegistrations,
      feeClearanceRate,
      hallTicketsGenerated,
      hallTicketsIssued,
      hallTicketDenominator,
      expectedMarksCount,
      enteredMarksCount,
      validatedMarksCount,
      pendingMarksEntry,
      pendingMarksVerification,
      pendingResultApproval,
      publishedResults,
      revaluationRequests,
      pendingRevaluations,
      notificationCount,
      publishedNotifications,
      draftNotifications,
      condonationSubmitted: condonationPending,
      condonationApproved,
      condonationRejected,
      publishedSchedulesCount,
      draftSchedulesCount,
      examFeeTotalBilled,
      examFeeTotalCollected,
      examFeeTotalOutstanding,
      allocatedRoomsCount,
      publishedSeatingCount,
      publishedRostersCount,
      finalizedAttendanceCount,
      openIncidentsCount,
      reconciledBookletsCount,
      unreconciledBookletsCount,
      approvedAccommodationsCount,
      questionPapersCount,
      questionPapersApprovedOrReleasedCount,
      questionPapersReleasedCount,
      anonymousScriptsCount,
      assignedScriptsCount,
      lockedMarksCount,
      evaluatorAllocationsCount,
      resultVersionsCount,
    },
    sessionsOverview,
    readiness,
    upcomingSchedules,
    actionItems,
  };
}
