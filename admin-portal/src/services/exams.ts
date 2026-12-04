import api from './api';

export interface ExamDashboardFilters {
  academicYearId?: string;
  semesterId?: string;
  programmeId?: string;
  departmentId?: string;
  examSessionId?: string;
  examType?: string;
  regulationId?: string;
}

export interface ReadinessStage {
  key: string;
  label: string;
  status: 'ready' | 'in_progress' | 'not_started' | 'unavailable';
  available: boolean;
  completed: number;
  total: number;
  percent: number | null;
  detail: string;
}

export interface ExamDashboardResponse {
  filtersApplied: ExamDashboardFilters & { scopedDepartmentIds?: string[] | null };
  summary: {
    activeExamSessions: number;
    totalSessions?: number;
    upcomingExams: number;
    registeredStudents?: number;
    totalRegistrations: number;
    activeRegistrations?: number;
    eligibleStudents: number;
    ineligibleStudents: number;
    eligibleRegistrations?: number;
    ineligibleRegistrations?: number;
    pendingEligibilityVerification: number;
    feeClearedRegistrations: number;
    feeClearanceRate: number | null;
    hallTicketsGenerated: number;
    hallTicketsIssued: number;
    hallTicketDenominator?: number;
    expectedMarksCount?: number;
    enteredMarksCount?: number;
    validatedMarksCount?: number;
    pendingMarksEntry: number;
    pendingMarksVerification: number;
    pendingResultApproval: number;
    publishedResults: number;
    revaluationRequests: number;
    pendingRevaluations: number;
    notificationCount?: number;
    publishedNotifications?: number;
    draftNotifications?: number;
    condonationSubmitted?: number;
    condonationApproved?: number;
    condonationRejected?: number;
    publishedSchedulesCount?: number;
    draftSchedulesCount?: number;
    examFeeTotalBilled?: number;
    examFeeTotalCollected?: number;
    examFeeTotalOutstanding?: number;
    allocatedRoomsCount?: number;
    publishedSeatingCount?: number;
    publishedRostersCount?: number;
    finalizedAttendanceCount?: number;
    openIncidentsCount?: number;
    reconciledBookletsCount?: number;
    unreconciledBookletsCount?: number;
    approvedAccommodationsCount?: number;
    questionPapersCount?: number;
    questionPapersApprovedOrReleasedCount?: number;
    questionPapersReleasedCount?: number;
    anonymousScriptsCount?: number;
    assignedScriptsCount?: number;
    lockedMarksCount?: number;
    evaluatorAllocationsCount?: number;
  };
  sessionsOverview: Array<{
    _id: string;
    code: string;
    name: string;
    examType: string;
    status: string;
    academicYear?: { _id: string; code: string; label: string } | null;
    semesters?: Array<{ _id: string; number: number; year: number; status: string }>;
    regulation?: { _id: string; code: string; name: string } | null;
    registrationOpenAt: string;
    registrationCloseAt: string;
    examStartDate: string;
    examEndDate: string;
    registrationCount: number;
    hallTicketsIssued: number;
    scheduleCount: number;
    publishedResultCount: number;
  }>;
  readiness: ReadinessStage[];
  upcomingSchedules: Array<{
    _id: string;
    examType: string;
    date: string;
    startTime: string;
    endTime: string;
    venue?: string;
    status: string;
    courseId?: { _id: string; code: string; name: string };
    semesterId?: { _id: string; number: number; year: number };
  }>;
  actionItems: Array<{
    id: string;
    severity: 'warning' | 'info' | 'action';
    title: string;
    detail: string;
    to?: string;
    ctaLabel?: string;
  }>;
}

export const getExamDashboard = (filters: ExamDashboardFilters = {}): Promise<ExamDashboardResponse> => {
  const cleaned = Object.fromEntries(
    Object.entries(filters).filter(([, v]) => v !== undefined && v !== ''),
  );
  return api.get('/academics/exams/dashboard', { params: cleaned }).then((r) => r.data);
};

// ─── Exam Sessions ─────────────────────────────────────────────────────────

export const listExamSessions = (params: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  examType?: string;
  academicYearId?: string;
  programmeId?: string;
  departmentId?: string;
  regulationId?: string;
} = {}) => {
  const cleaned = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== ''),
  );
  return api.get('/academics/exam-sessions', { params: cleaned }).then((r) => r.data);
};

export const getExamSession = (id: string) =>
  api.get(`/academics/exam-sessions/${id}`).then((r) => r.data);

export const getExamSessionHistory = (id: string) =>
  api.get(`/academics/exam-sessions/${id}/history`).then((r) => r.data as { items: any[] });

export const createExamSession = (data: Record<string, unknown>) =>
  api.post('/academics/exam-sessions', data).then((r) => r.data);

export const updateExamSession = (id: string, data: Record<string, unknown>) =>
  api.put(`/academics/exam-sessions/${id}`, data).then((r) => r.data);

export const transitionExamSession = (id: string, targetStatus: string, reason?: string) =>
  api.post(`/academics/exam-sessions/${id}/transition`, { targetStatus, ...(reason ? { reason } : {}) }).then((r) => r.data);

export const deleteExamSession = (id: string) =>
  api.delete(`/academics/exam-sessions/${id}`).then((r) => r.data);

// ─── Exam Policies (Versioned) ────────────────────────────────────────────

export const listExamPolicies = (params: {
  page?: number;
  limit?: number;
  search?: string;
  regulationId?: string;
  programmeId?: string;
  examType?: string;
  status?: string;
  excludeRetired?: boolean;
  compatibleExamType?: string;
  compatibleRegulationId?: string;
  compatibleProgrammeIds?: string;
  compatibleDepartmentIds?: string;
} = {}) => {
  const cleaned = Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== ''),
  );
  return api.get('/academics/exam-policies', { params: cleaned }).then((r) => r.data);
};

export const getExamPolicy = (id: string) =>
  api.get(`/academics/exam-policies/${id}`).then((r) => r.data);

export const getExamPolicyHistory = (id: string) =>
  api.get(`/academics/exam-policies/${id}/history`).then((r) => r.data as { items: any[] });

export const createExamPolicy = (data: Record<string, unknown>) =>
  api.post('/academics/exam-policies', data).then((r) => r.data);

export const updateExamPolicyVersion = (policyId: string, versionId: string, data: Record<string, unknown>) =>
  api.put(`/academics/exam-policies/${policyId}/versions/${versionId}`, data).then((r) => r.data);

export const createNextPolicyVersion = (
  policyId: string,
  data: { cloneFromVersionId?: string; summary?: string; overrides?: Record<string, unknown> } = {},
) => api.post(`/academics/exam-policies/${policyId}/versions`, data).then((r) => r.data);

export const publishExamPolicyVersion = (policyId: string, versionId: string) =>
  api.post(`/academics/exam-policies/${policyId}/versions/${versionId}/publish`).then((r) => r.data);

export const archiveExamPolicy = (policyId: string) =>
  api.post(`/academics/exam-policies/${policyId}/archive`).then((r) => r.data);

export const deleteExamPolicy = (policyId: string) =>
  api.delete(`/academics/exam-policies/${policyId}`).then((r) => r.data);

// ─── Phase 2: Notifications + Juvi Notice Bridge ──────────────────────────

export const listExamNotifications = (params: {
  examSessionId?: string;
  status?: string;
  category?: string;
  page?: number;
  limit?: number;
} = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/notifications', { params: cleaned }).then((r) => r.data);
};

export const createExamNotificationDraft = (data: Record<string, unknown>) =>
  api.post('/academics/exams/notifications', data).then((r) => r.data);

export const updateExamNotificationDraft = (id: string, data: Record<string, unknown>) =>
  api.put(`/academics/exams/notifications/${id}`, data).then((r) => r.data);

export const approveExamNotification = (id: string, reason?: string) =>
  api.post(`/academics/exams/notifications/${id}/approve`, reason ? { reason } : {}).then((r) => r.data);

export const publishExamNotificationToJuvi = (id: string, data: { office?: string; reason?: string } = {}) =>
  api.post(`/academics/exams/notifications/${id}/publish`, data).then((r) => r.data);

// ─── Phase 2: Session-Aware Registrations & Attempt History ───────────────

export const listSessionRegistrations = (params: {
  examSessionId?: string;
  studentId?: string;
  courseId?: string;
  status?: string;
  eligibilityStatus?: string;
  page?: number;
  limit?: number;
} = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/registrations', { params: cleaned }).then((r) => r.data);
};

export const previewExamRegistrations = (data: Record<string, unknown>) =>
  api.post('/academics/exams/registrations/preview', data).then((r) => r.data);

export const commitExamRegistrations = (data: Record<string, unknown>) =>
  api.post('/academics/exams/registrations/commit', data).then((r) => r.data);

export const transitionSessionRegistration = (
  id: string,
  data: { action: 'approve' | 'reject' | 'cancel'; reason?: string; countsTowardAttemptLimit?: boolean },
) => api.post(`/academics/exams/registrations/${id}/transition`, data).then((r) => r.data);

export const getStudentAttemptHistory = (studentId: string) =>
  api.get(`/academics/exams/students/${studentId}/attempts`).then((r) => r.data);

// ─── Phase 2: Policy-Pinned Eligibility & Condonation ─────────────────────

export const verifySessionEligibility = (data: {
  examSessionId: string;
  studentId?: string;
  registrationIds?: string[];
}) => api.post('/academics/exams/eligibility/verify', data).then((r) => r.data);

export const grantRegistrationException = (registrationId: string, reason: string) =>
  api.post(`/academics/exams/eligibility/${registrationId}/exception`, { reason }).then((r) => r.data);

export const submitSessionCondonation = (data: {
  examSessionId: string;
  studentId: string;
  courseOfferingId: string;
  semesterId: string;
  reason: 'medical' | 'od' | 'family_emergency' | 'other';
  description: string;
  classesRequested: number;
  supportingDocuments?: string[];
}) => api.post('/academics/exams/condonations', data).then((r) => r.data);

export const reviewSessionCondonation = (
  id: string,
  data: { decision: 'approved' | 'rejected'; reviewRemarks?: string },
) => api.post(`/academics/exams/condonations/${id}/review`, data).then((r) => r.data);

export const listCondonationRequests = (params: { page?: number; limit?: number; status?: string; examSessionId?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/condonation-requests', { params: cleaned }).then((r) => r.data);
};

// ─── Phase 2: Server-Calculated Exam Fees & Finance Bridges ────────────────

export interface ExamFeePreviewRow {
  studentId: string; rollNumber?: string; studentName?: string; courseCount?: number;
  grossTotal?: number; netPayable?: number; lines?: Array<{ description: string }>; error?: string;
}
export interface ExamFeeReportRow {
  studentId: string; rollNumber?: string; studentName?: string;
  clearanceStatus: 'cleared' | 'outstanding' | 'unknown'; hasActiveFinancialHold: boolean;
  invoice: { invoiceId?: string; invoiceNumber?: string; status?: string; netPayable: number; paid: number; outstanding: number } | null;
}
export interface ExamFeeReport {
  examSessionId: string; sessionCode: string;
  totals: { students: number; billed: number; paid: number; outstanding: number; cleared: number; due: number; unbilled: number };
  rows: ExamFeeReportRow[];
}

export const previewSessionExamFees = (data: {
  examSessionId: string;
  feeKind?: 'regular' | 'supplementary' | 'improvement' | 'condonation';
  studentIds?: string[];
  programmeId?: string;
  departmentId?: string;
}) => api.post<{ items: ExamFeePreviewRow[] }>('/academics/exams/fees/preview', data).then((r) => r.data);

export const generateBulkSessionExamFees = (data: {
  examSessionId: string;
  feeKind?: 'regular' | 'supplementary' | 'improvement' | 'condonation';
  studentIds?: string[];
  programmeId?: string;
  departmentId?: string;
  dueDate?: string;
}) => api.post('/academics/exams/fees/generate', data).then((r) => r.data);

export const reconcileSessionPayments = (data: { examSessionId: string; studentIds?: string[] }) =>
  api.post('/academics/exams/fees/reconcile', data).then((r) => r.data);

export const applySessionFeeWaiver = (data: {
  examSessionId: string;
  studentId: string;
  registrationId?: string;
  waiverAmount?: number;
  fullWaiver?: boolean;
  zeroChargeAuthorized?: boolean;
  reason: string;
}) => api.post('/academics/exams/fees/waiver', data).then((r) => r.data);

export const getSessionOutstandingFeeReport = (examSessionId: string) =>
  api.get<ExamFeeReport>('/academics/exams/fees/outstanding', { params: { examSessionId } }).then((r) => r.data);

// ─── Phase 2: Examination Timetables ──────────────────────────────────────

export const listSessionTimetables = (params: { examSessionId?: string; status?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/timetables', { params: cleaned }).then((r) => r.data);
};

export const createTimetableDraft = (data: Record<string, unknown>) =>
  api.post('/academics/exams/timetables/draft', data).then((r) => r.data);

export const autoGenerateTimetableDrafts = (data: Record<string, unknown>) =>
  api.post('/academics/exams/timetables/auto-generate', data).then((r) => r.data);

export const approveTimetableSchedule = (id: string) =>
  api.post(`/academics/exams/timetables/${id}/approve`).then((r) => r.data);

export const publishTimetableSchedule = (id: string) =>
  api.post(`/academics/exams/timetables/${id}/publish`).then((r) => r.data);

export const revisePublishedTimetable = (id: string, data: Record<string, unknown>) =>
  api.post(`/academics/exams/timetables/${id}/revise`, data).then((r) => r.data);

export const cancelTimetableSchedule = (id: string, reason: string) =>
  api.post(`/academics/exams/timetables/${id}/cancel`, { reason }).then((r) => r.data);

export const downloadTimetableExport = async (examSessionId: string, format: 'pdf' | 'csv') => {
  const res = await api.get(`/academics/exams/timetables/export/${format}`, {
    params: { examSessionId },
    responseType: 'blob',
  });
  return res.data as Blob;
};

// ─── Phase 3: Centres, Seating, Invigilation, Hall Tickets, Operations ───

export const listSessionCentres = (examSessionId: string) =>
  api.get('/academics/exams/centres', { params: { examSessionId } }).then((r) => r.data);

export const allocateSessionCentres = (data: {
  examSessionId: string;
  centreTemplateId?: string;
  allocations?: Array<{ examRoomId: string; allocatedCapacity?: number; invigilatorsRequired?: number; accessible?: boolean; accessibilityNotes?: string }>;
}) => api.post('/academics/exams/centres/allocate', data).then((r) => r.data);

export const releaseSessionCentre = (allocationId: string) =>
  api.delete(`/academics/exams/centres/${allocationId}`).then((r) => r.data);

export const listSessionSeatingPlans = (params: { examSessionId?: string; examScheduleId?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/seating', { params: cleaned }).then((r) => r.data);
};

export const generateSessionSeatingPlan = (data: {
  examSessionId: string;
  examScheduleId: string;
  roomIds?: string[];
  respectAccommodations?: boolean;
}) => api.post('/academics/exams/seating/generate', data).then((r) => r.data);

export const swapSeatingAssignments = (data: {
  fromPlanId: string;
  fromSeatNumber: string;
  toPlanId: string;
  toSeatNumber: string;
  reason: string;
}) => api.post('/academics/exams/seating/swap', data).then((r) => r.data);

export const finalizeSeatingPlan = (id: string) =>
  api.post(`/academics/exams/seating/${id}/finalize`).then((r) => r.data);

export const downloadSeatingExport = async (examScheduleId: string, format: 'pdf' | 'csv') => {
  const res = await api.get(`/academics/exams/seating/export/${format}`, {
    params: { examScheduleId },
    responseType: 'blob',
  });
  return res.data as Blob;
};

export const listSessionInvigilation = (params: { examSessionId?: string; examScheduleId?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/invigilation', { params: cleaned }).then((r) => r.data);
};

export const generateSessionInvigilation = (data: {
  examSessionId: string;
  examScheduleId: string;
  maxDutiesPerFaculty?: number;
}) => api.post('/academics/exams/invigilation/generate', data).then((r) => r.data);

export const assignOrReplaceDuty = (data: {
  examScheduleId: string;
  roomName: string;
  oldFacultyId?: string;
  newFacultyId: string;
  role?: 'chief' | 'assistant' | 'flying_squad';
  reason: string;
}) => api.post('/academics/exams/invigilation/assign', data).then((r) => r.data);

export const publishInvigilationRoster = (id: string, data: { notifyFaculty?: boolean; reason?: string } = {}) =>
  api.post(`/academics/exams/invigilation/${id}/publish`, data).then((r) => r.data);

export const listMyFacultyDuties = () =>
  api.get('/academics/exams/my-duties').then((r) => r.data);

export const listSessionHallTickets = (params: { examSessionId?: string; status?: string; page?: number; limit?: number } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/hall-tickets', { params: cleaned }).then((r) => r.data);
};

export const previewHallTicketCandidates = (examSessionId: string) =>
  api.get('/academics/exams/hall-tickets/preview', { params: { examSessionId } }).then((r) => r.data);

export const generateSessionHallTickets = (data: { examSessionId: string; studentIds?: string[]; issueImmediately?: boolean }) =>
  api.post('/academics/exams/hall-tickets/generate', data).then((r) => r.data);

export const issueSessionHallTickets = (data: { examSessionId: string; ticketIds?: string[] }) =>
  api.post('/academics/exams/hall-tickets/issue', data).then((r) => r.data);

export const revokeSessionHallTicket = (id: string, reason: string) =>
  api.post(`/academics/exams/hall-tickets/${id}/revoke`, { reason }).then((r) => r.data);

export const reissueSessionHallTicket = (id: string, reason: string) =>
  api.post(`/academics/exams/hall-tickets/${id}/reissue`, { reason }).then((r) => r.data);

export const downloadHallTicketPdf = async (id: string) => {
  const res = await api.get(`/academics/exams/hall-tickets/${id}/pdf`, { responseType: 'blob' });
  return res.data as Blob;
};

export const downloadBulkHallTicketsPdf = async (examSessionId: string) => {
  const res = await api.get('/academics/exams/hall-tickets/export/pdf', {
    params: { examSessionId },
    responseType: 'blob',
  });
  return res.data as Blob;
};

export const verifyPublicHallTicket = (token: string) =>
  api.get(`/public/hall-tickets/verify/${encodeURIComponent(token)}`).then((r) => r.data);

export const getScheduleAttendanceRoster = (examScheduleId: string) =>
  api.get('/academics/exams/attendance/roster', { params: { examScheduleId } }).then((r) => r.data);

export const saveExamAttendanceDraft = (data: {
  examScheduleId: string;
  entries: Array<{ studentId: string; status: 'present' | 'absent' | 'malpractice' | 'withheld' | 'excused'; remarks?: string }>;
}) => api.post('/academics/exams/attendance/save', data).then((r) => r.data);

export const finalizeExamAttendance = (data: { examScheduleId: string; reason?: string }) =>
  api.post('/academics/exams/attendance/finalize', data).then((r) => r.data);

export const correctExamAttendance = (scheduleId: string, data: { studentId: string; toStatus: string; reason: string }) =>
  api.post(`/academics/exams/attendance/${scheduleId}/correct`, data).then((r) => r.data);

export const listExamIncidents = (params: { examSessionId?: string; status?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/incidents', { params: cleaned }).then((r) => r.data);
};

export const reportExamIncident = (data: Record<string, unknown>) =>
  api.post('/academics/exams/incidents', data).then((r) => r.data);

export const reviewExamIncident = (id: string, data: Record<string, unknown>) =>
  api.post(`/academics/exams/incidents/${id}/review`, data).then((r) => r.data);

export const listExamBooklets = (params: { examSessionId?: string; examScheduleId?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/booklets', { params: cleaned }).then((r) => r.data);
};

export const issueBookletBundle = (data: Record<string, unknown>) =>
  api.post('/academics/exams/booklets/issue', data).then((r) => r.data);

export const recordBookletUsage = (id: string, data: Record<string, unknown>) =>
  api.post(`/academics/exams/booklets/${id}/usage`, data).then((r) => r.data);

export const reconcileBookletBundle = (id: string, reconciliationNotes?: string) =>
  api.post(`/academics/exams/booklets/${id}/reconcile`, { reconciliationNotes }).then((r) => r.data);

export const listExamAccommodations = (params: { examSessionId?: string; status?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/accommodations', { params: cleaned }).then((r) => r.data);
};

export const upsertExamAccommodation = (data: Record<string, unknown>) =>
  api.post('/academics/exams/accommodations', data).then((r) => r.data);

export const decideExamAccommodation = (id: string, data: Record<string, unknown>) =>
  api.post(`/academics/exams/accommodations/${id}/decide`, data).then((r) => r.data);

// ═══ Phase 4: Confidential Question Papers, Evaluation & Marks ═══

export const listExamEvaluators = () =>
  api.get('/academics/exam-config/evaluators', { params: { limit: 200 } }).then((r) => r.data);

export const listQuestionPaperBlueprints = () =>
  api.get('/academics/exam-config/question-papers', { params: { limit: 200 } }).then((r) => r.data);

export const listQuestionPapers = (params: { examSessionId?: string; courseId?: string; status?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/question-papers', { params: cleaned }).then((r) => r.data);
};

export const listMyQuestionPapers = () =>
  api.get('/academics/exams/question-papers/my').then((r) => r.data);

export const createQuestionPaper = (data: Record<string, unknown>) =>
  api.post('/academics/exams/question-papers', data).then((r) => r.data);

export const uploadQuestionPaperFile = (id: string, file: File) => {
  const form = new FormData();
  form.append('file', file);
  return api.post(`/academics/exams/question-papers/${id}/upload`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then((r) => r.data);
};

export const submitQuestionPaper = (id: string, remarks?: string) =>
  api.post(`/academics/exams/question-papers/${id}/submit`, { remarks }).then((r) => r.data);

export const scrutinizeQuestionPaper = (id: string, decision: 'approve' | 'request_changes', remarks: string) =>
  api.post(`/academics/exams/question-papers/${id}/scrutinize`, { decision, remarks }).then((r) => r.data);

export const moderateQuestionPaper = (id: string, remarks: string) =>
  api.post(`/academics/exams/question-papers/${id}/moderate`, { remarks }).then((r) => r.data);

export const approveQuestionPaper = (id: string, remarks?: string) =>
  api.post(`/academics/exams/question-papers/${id}/approve`, { remarks }).then((r) => r.data);

export const releaseQuestionPaper = (id: string, data: { releaseWindowEnd?: string; emergencyReplace?: boolean; emergencyReason?: string } = {}) =>
  api.post(`/academics/exams/question-papers/${id}/release`, data).then((r) => r.data);

export const downloadQuestionPaperFile = (id: string) =>
  api.get(`/academics/exams/question-papers/${id}/file`, { responseType: 'blob' }).then((r) => r.data as Blob);

export const getQuestionPaperAuditLogs = (id: string) =>
  api.get(`/academics/exams/question-papers/${id}/audit-logs`).then((r) => r.data);

export const generateAnonymousScripts = (data: { examSessionId: string; courseId?: string }) =>
  api.post('/academics/exams/evaluation/scripts/generate', data).then((r) => r.data);

export const listExamScripts = (params: { examSessionId?: string; courseId?: string; evaluationStatus?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/evaluation/scripts', { params: cleaned }).then((r) => r.data);
};

export const listEvaluatorAllocations = (params: { examSessionId?: string; courseId?: string; evaluatorId?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/evaluation/allocations', { params: cleaned }).then((r) => r.data);
};

export const allocateEvaluatorBundle = (data: Record<string, unknown>) =>
  api.post('/academics/exams/evaluation/allocations', data).then((r) => r.data);

export const listMyEvaluatorAllocations = () =>
  api.get('/academics/exams/evaluation/my-allocations').then((r) => r.data);

export const listMyMaskedScripts = (params: { examSessionId?: string; courseId?: string; bundleCode?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/evaluation/my-scripts', { params: cleaned }).then((r) => r.data);
};

export const listSessionExternalMarks = (params: { examSessionId?: string; courseId?: string; verificationStatus?: string } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/evaluation/marks', { params: cleaned }).then((r) => r.data);
};

export const enterMarksBatch = (data: Record<string, unknown>) =>
  api.post('/academics/exams/evaluation/marks/enter', data).then((r) => r.data);

export const previewMarksSpreadsheet = (examSessionId: string, courseId: string, file: File) => {
  const form = new FormData();
  form.append('examSessionId', examSessionId);
  form.append('courseId', courseId);
  form.append('file', file);
  return api.post('/academics/exams/evaluation/marks/import/preview', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then((r) => r.data);
};

export const commitMarksSpreadsheet = (examSessionId: string, courseId: string, file: File) => {
  const form = new FormData();
  form.append('examSessionId', examSessionId);
  form.append('courseId', courseId);
  form.append('file', file);
  return api.post('/academics/exams/evaluation/marks/import/commit', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then((r) => r.data);
};

export const verifyMarksBatch = (data: { examSessionId: string; courseId: string; markIds?: string[] }) =>
  api.post('/academics/exams/evaluation/marks/verify', data).then((r) => r.data);

export const moderateMarksBatch = (data: { examSessionId: string; courseId: string; markIds?: string[]; graceDelta?: number; setModeratedMarks?: number; reason: string }) =>
  api.post('/academics/exams/evaluation/marks/moderate', data).then((r) => r.data);

export const lockCourseSessionMarks = (data: { examSessionId: string; courseId: string }) =>
  api.post('/academics/exams/evaluation/marks/lock', data).then((r) => r.data);

export const unlockOrCorrectLockedMark = (id: string, data: { action: 'unlock' | 'correct'; reason: string; marksObtained?: number; markStatus?: string; remarks?: string }) =>
  api.post(`/academics/exams/evaluation/marks/${id}/unlock-or-correct`, data).then((r) => r.data);

// ═══ Phase 5: Results Management, Approval Hierarchy & Versioning ═══

export const previewSessionResults = (data: { examSessionId: string; semesterId?: string; courseId?: string; studentIds?: string[]; allowSubmittedMarks?: boolean }) =>
  api.post('/academics/exams/results/preview', data).then((r) => r.data);

export const computeSessionResults = (data: { examSessionId: string; semesterId?: string; studentIds?: string[] }) =>
  api.post('/academics/exams/results/compute', data).then((r) => r.data);

export const deptVerifyResults = (data: { examSessionId: string; semesterId?: string; studentIds?: string[]; remarks?: string }) =>
  api.post('/academics/exams/results/dept-verify', data).then((r) => r.data);

export const boardReviewResults = (data: { examSessionId: string; semesterId?: string; studentIds?: string[]; boardDecision?: string }) =>
  api.post('/academics/exams/results/board-review', data).then((r) => r.data);

export const approveSessionResults = (data: { examSessionId: string; semesterId?: string; studentIds?: string[]; reason?: string }) =>
  api.post('/academics/exams/results/approve', data).then((r) => r.data);

export const publishSessionResults = (data: { examSessionId: string; semesterId?: string; studentIds?: string[]; reason?: string }) =>
  api.post('/academics/exams/results/publish', data).then((r) => r.data);

export const correctPublishedResult = (
  id: string,
  data: {
    reason: string;
    markAdjustments?: Array<{ courseId: string; externalMarks?: number; markStatus?: 'present' | 'absent' | 'withheld' | 'malpractice' }>;
  },
) => api.post(`/academics/exams/results/${id}/correct`, data).then((r) => r.data);

export const listSessionResults = (params: { examSessionId?: string; semesterId?: string; status?: string; studentId?: string; page?: number; limit?: number } = {}) => {
  const cleaned = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return api.get('/academics/exams/results', { params: cleaned }).then((r) => r.data);
};

export const listResultVersions = (id: string) =>
  api.get(`/academics/exams/results/${id}/versions`).then((r) => r.data);

export const getSessionResultAnalytics = (examSessionId: string, semesterId?: string) =>
  api.get('/academics/exams/results/analytics', { params: semesterId ? { examSessionId, semesterId } : { examSessionId } }).then((r) => r.data);

export const listBacklogsRegister = (params: { page?: number; limit?: number; studentId?: string } = {}) =>
  api.get('/academics/backlogs', { params }).then((r) => r.data);


