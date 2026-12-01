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
