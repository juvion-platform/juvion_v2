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
