import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Award,
  Play,
  CheckCircle2,
  ShieldCheck,
  Send,
  History,
  FileEdit,
  BarChart3,
  AlertTriangle,
  BookOpenCheck,
} from 'lucide-react';
import {
  listExamSessions,
  previewSessionResults,
  computeSessionResults,
  deptVerifyResults,
  boardReviewResults,
  approveSessionResults,
  publishSessionResults,
  correctPublishedResult,
  listSessionResults,
  listResultVersions,
  getSessionResultAnalytics,
  listBacklogsRegister,
} from '../../services/exams';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import StatCard from '../../components/ui/StatCard';
import { usePermission } from '../../hooks/usePermission';
import { useAuthStore } from '../../stores/authStore';
import { toast } from '../../stores/toastStore';

type TabKey = 'preview_compute' | 'workflow' | 'backlogs' | 'analytics';

const STATUS_BADGE: Record<string, 'default' | 'info' | 'warning' | 'success' | 'danger'> = {
  draft: 'default',
  computed: 'info',
  dept_verified: 'info',
  board_review: 'warning',
  approved: 'warning',
  published: 'success',
  superseded: 'default',
};

export default function ExamResultsPage() {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const canCreateResults = usePermission('academics', 'create', 'results');
  const canUpdateResults = usePermission('academics', 'update', 'results');
  const canApproveResults = usePermission('academics', 'approve', 'results');
  const isStrictExamBranch =
    ['super_admin', 'admin', 'principal'].includes(user?.role ?? '') ||
    user?.personaType === 'ST-EXAM';

  const [tab, setTab] = useState<TabKey>('workflow');
  const [sessionId, setSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [allowSubmittedMarks, setAllowSubmittedMarks] = useState(false);
  const [previewData, setPreviewData] = useState<any | null>(null);

  const [transitionModal, setTransitionModal] = useState<{ mode: 'dept_verify' | 'board_review' | 'approve' | 'publish'; title: string } | null>(null);
  const [transitionReason, setTransitionReason] = useState('');

  const [versionsTargetId, setVersionsTargetId] = useState<string | null>(null);
  const [correctTarget, setCorrectTarget] = useState<any | null>(null);
  const [correctReason, setCorrectReason] = useState('');

  const {
    data: sessionsData,
    isLoading: sessionsLoading,
    error: sessionsError,
  } = useQuery({
    queryKey: ['exam-sessions-results'],
    queryFn: () => listExamSessions({ limit: 100 }),
  });

  const sessions = sessionsData?.items || [];
  const defaultSession =
    sessions.find((s: any) => s.examPolicyId && ['registration_open', 'active', 'completed'].includes(s.status)) ||
    sessions.find((s: any) => s.examPolicyId) ||
    sessions[0];
  const activeSessionId = sessionId || defaultSession?._id || '';
  const activeSession = sessions.find((s: any) => s._id === activeSessionId);

  const {
    data: resultsData,
    isLoading: resultsLoading,
    error: resultsError,
  } = useQuery({
    queryKey: ['exam-phase5-results', activeSessionId, statusFilter],
    queryFn: () => listSessionResults({ examSessionId: activeSessionId || undefined, status: statusFilter || undefined, limit: 100 }),
    enabled: Boolean(activeSessionId),
  });

  const {
    data: analyticsData,
    isLoading: analyticsLoading,
    error: analyticsError,
  } = useQuery({
    queryKey: ['exam-phase5-analytics', activeSessionId],
    queryFn: () => getSessionResultAnalytics(activeSessionId),
    enabled: Boolean(activeSessionId && activeSession?.examPolicyId && tab === 'analytics'),
  });

  const {
    data: backlogsData,
    isLoading: backlogsLoading,
    error: backlogsError,
  } = useQuery({
    queryKey: ['exam-phase5-backlogs'],
    queryFn: () => listBacklogsRegister({ limit: 100 }),
    enabled: tab === 'backlogs',
  });

  const {
    data: versionsData,
    isLoading: versionsLoading,
    error: versionsError,
  } = useQuery({
    queryKey: ['exam-phase5-versions', versionsTargetId],
    queryFn: () => listResultVersions(versionsTargetId!),
    enabled: Boolean(versionsTargetId),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['exam-phase5-results'] });
    qc.invalidateQueries({ queryKey: ['exam-phase5-analytics'] });
    qc.invalidateQueries({ queryKey: ['exam-phase5-backlogs'] });
    qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
  };

  const previewMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => previewSessionResults({ examSessionId: activeSessionId, allowSubmittedMarks }),
    onSuccess: (res) => {
      setPreviewData(res);
      toast.success(`Preview computed: ${res.summary.readyStudents} ready, ${res.summary.blockedStudents} blocked`);
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Preview failed'),
  });

  const computeMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => computeSessionResults({ examSessionId: activeSessionId }),
    onSuccess: (res) => {
      toast.success(`Computed ${res.processedCount} result(s) (policy v${res.policyVersion}); ${res.skippedLocked.length} locked skipped`);
      setTab('workflow');
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Computation failed'),
  });

  const transitionMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: async () => {
      if (!transitionModal) return;
      if (transitionModal.mode === 'dept_verify') {
        return deptVerifyResults({ examSessionId: activeSessionId, remarks: transitionReason });
      }
      if (transitionModal.mode === 'board_review') {
        return boardReviewResults({ examSessionId: activeSessionId, boardDecision: transitionReason || 'Reviewed by Examination Board' });
      }
      if (transitionModal.mode === 'approve') {
        return approveSessionResults({ examSessionId: activeSessionId, reason: transitionReason });
      }
      return publishSessionResults({ examSessionId: activeSessionId, reason: transitionReason });
    },
    onSuccess: (res: any) => {
      const cnt = res?.verifiedCount ?? res?.reviewedCount ?? res?.approvedCount ?? res?.publishedCount ?? 0;
      toast.success(`Updated ${cnt} result record(s)`);
      setTransitionModal(null);
      setTransitionReason('');
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Transition failed'),
  });

  const correctMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => correctPublishedResult(correctTarget._id, { reason: correctReason }),
    onSuccess: (res) => {
      toast.success(`Created ResultVersion v${res.resultVersion?.version} — queued for re-approval and republication`);
      setCorrectTarget(null);
      setCorrectReason('');
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Correction failed'),
  });

  const resultRows = resultsData?.items || [];
  const backlogs = backlogsData?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy flex items-center gap-2">
            <Award className="text-indigo-600" size={24} />
            Results Management &amp; Versioning
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Policy-driven SGPA/CGPA computation, separated approval vs publication, immutable ResultVersion snapshots &amp; analytics.
          </p>
        </div>
        <div className="min-w-[280px]">
          <label className="text-xs font-medium text-gray-600 block mb-1">Examination Session</label>
          <select
            className="input text-sm"
            aria-label="Examination Session"
            disabled={sessionsLoading}
            value={activeSessionId}
            onChange={(e) => {
              setSessionId(e.target.value);
              setPreviewData(null);
            }}
          >
            {sessionsLoading && sessions.length === 0 ? (
              <option value="">Loading sessions...</option>
            ) : (
              sessions.map((s: any) => (
                <option key={s._id} value={s._id}>
                  {s.code} — {s.name} ({s.examType})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {sessionsError && (
        <div role="alert" className="card p-3 border-red-200 bg-red-50 text-xs text-red-700">
          Failed to load examination sessions. Please refresh or retry.
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex flex-wrap gap-2 border-b border-gray-200 pb-2">
        {[
          { key: 'workflow', label: 'Workflow & Publication', icon: ShieldCheck },
          { key: 'preview_compute', label: 'Preview & Compute Engine', icon: Play },
          { key: 'backlogs', label: 'Backlog Ledger', icon: BookOpenCheck },
          { key: 'analytics', label: 'Analytics & Distribution', icon: BarChart3 },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as TabKey)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                active ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'
              }`}
            >
              <Icon size={14} />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'preview_compute' && (
        <div className="space-y-4">
          <div className="card p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold text-gray-900">Deterministic Policy Grading Engine (AC15.1)</div>
              <p className="text-xs text-gray-500">
                Uses the session&apos;s pinned ExamPolicy version &amp; GradeTemplate snapshot. Missing or unverified marks stay incomplete instead of silent 0s.
              </p>
              <label className="inline-flex items-center gap-2 text-xs text-gray-700 pt-1">
                <input
                  type="checkbox"
                  checked={allowSubmittedMarks}
                  onChange={(e) => setAllowSubmittedMarks(e.target.checked)}
                />
                Include unverified submitted marks (for dry-run inspection only)
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!activeSessionId || previewMut.isPending}
                onClick={() => previewMut.mutate()}
                className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5"
              >
                <Play size={14} /> Dry-Run Preview
              </button>
              {canCreateResults && isStrictExamBranch && (
                <button
                  type="button"
                  disabled={!activeSessionId || computeMut.isPending}
                  onClick={() => computeMut.mutate()}
                  className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5"
                >
                  <CheckCircle2 size={14} /> Compute &amp; Freeze Draft Results
                </button>
              )}
            </div>
          </div>

          {previewData && (
            <div className="space-y-4">
              <div className="card p-4 flex flex-wrap gap-4 text-xs bg-indigo-50/40 border-indigo-200">
                <div><strong>Policy:</strong> {previewData.policy.code} v{previewData.policy.policyVersion}</div>
                <div><strong>Scale Source:</strong> {previewData.policy.scaleSource}</div>
                <div><strong>Attempt Rule:</strong> {previewData.policy.attemptSelection}</div>
                <div><strong>Failed Credits:</strong> {previewData.policy.failedCreditTreatment}</div>
                <div><strong>Hierarchy:</strong> {(previewData.policy.approvalHierarchy || []).join(' → ')}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <StatCard label="Students in Session" value={previewData.summary.totalStudents} icon={Award} />
                <StatCard label="Ready to Compute" value={previewData.summary.readyStudents} icon={CheckCircle2} color="bg-emerald-50 text-emerald-700" />
                <StatCard label="Blocked / Incomplete" value={previewData.summary.blockedStudents} icon={AlertTriangle} color="bg-amber-50 text-amber-700" />
                <StatCard label="Locked (Skipped)" value={previewData.summary.lockedStudents} icon={ShieldCheck} color="bg-indigo-50 text-indigo-700" />
              </div>
              <div className="card overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                      <th className="px-4 py-2.5">Student</th>
                      <th className="px-4 py-2.5">SGPA / CGPA</th>
                      <th className="px-4 py-2.5">Credits (Earned / Reg)</th>
                      <th className="px-4 py-2.5">Backlogs</th>
                      <th className="px-4 py-2.5">Outcome</th>
                      <th className="px-4 py-2.5">Blockers / Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 text-xs">
                    {(previewData.previews || []).map((p: any) => (
                      <tr key={p.studentId}>
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-gray-900">{p.rollNumber || p.studentId}</div>
                          <div className="text-gray-500">{p.studentName}</div>
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold">{p.sgpa} / {p.cgpa}</td>
                        <td className="px-4 py-2.5">{p.totalCreditsEarned} / {p.totalCreditsRegistered}</td>
                        <td className="px-4 py-2.5">{p.backlogs}</td>
                        <td className="px-4 py-2.5">
                          <Badge variant={p.result === 'pass' ? 'success' : p.result === 'fail' ? 'danger' : 'warning'}>
                            {p.result}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-amber-700">
                          {p.isLocked ? 'Locked (approved/published)' : p.blockers?.length ? p.blockers.join('; ') : 'Ready'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'workflow' && (
        <div className="space-y-4">
          <div className="card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <label className="text-xs font-medium text-gray-600">Status:</label>
              <select className="input text-xs py-1.5 w-44" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="computed">computed</option>
                <option value="dept_verified">dept_verified</option>
                <option value="board_review">board_review</option>
                <option value="approved">approved</option>
                <option value="published">published</option>
              </select>
            </div>
            <div className="flex flex-wrap gap-2">
              {canUpdateResults && (
                <button
                  type="button"
                  disabled={!activeSessionId}
                  onClick={() => {
                    setTransitionReason('');
                    setTransitionModal({ mode: 'dept_verify', title: 'Department Verification (HOD / Exam Cell)' });
                  }}
                  className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1"
                >
                  <CheckCircle2 size={13} /> Dept Verify
                </button>
              )}
              {canUpdateResults && isStrictExamBranch && (
                <button
                  type="button"
                  disabled={!activeSessionId}
                  onClick={() => {
                    setTransitionReason('');
                    setTransitionModal({ mode: 'board_review', title: 'Submit to Examination Board Review' });
                  }}
                  className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1"
                >
                  <ShieldCheck size={13} /> Board Review
                </button>
              )}
              {canApproveResults && isStrictExamBranch && (
                <>
                  <button
                    type="button"
                    disabled={!activeSessionId}
                    onClick={() => {
                      setTransitionReason('');
                      setTransitionModal({ mode: 'approve', title: 'Principal Approval (Locks Results Without Publishing)' });
                    }}
                    className="btn-secondary text-xs px-3 py-1.5 flex items-center gap-1 border-amber-300 text-amber-800 hover:bg-amber-50"
                  >
                    <Award size={13} /> Approve Results
                  </button>
                  <button
                    type="button"
                    disabled={!activeSessionId}
                    onClick={() => {
                      setTransitionReason('');
                      setTransitionModal({ mode: 'publish', title: 'Publish Approved Results to Students' });
                    }}
                    className="btn-primary text-xs px-3 py-1.5 flex items-center gap-1"
                  >
                    <Send size={13} /> Publish Results
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                  <th className="px-4 py-3">Student</th>
                  <th className="px-4 py-3">Policy / Version</th>
                  <th className="px-4 py-3">SGPA / CGPA</th>
                  <th className="px-4 py-3">Credits</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Stage</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-xs">
                {resultsLoading ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">Loading session results...</td></tr>
                ) : resultsError ? (
                  <tr><td colSpan={7} role="alert" className="px-4 py-8 text-center text-red-600">Failed to load session results.</td></tr>
                ) : resultRows.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-400">No session results found. Use Preview &amp; Compute first.</td></tr>
                ) : (
                  resultRows.map((r: any) => (
                    <tr key={r._id} className="hover:bg-gray-50/50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-gray-900">{r.studentId?.rollNumber || r.studentId?._id}</div>
                        <div className="text-gray-500">{r.studentId?.personId?.name || 'Student'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono">
                        Policy v{r.policyVersion || 1} · Result v{r.currentVersion || 1}
                        {r.correctionCount > 0 && <span className="ml-1 text-amber-700">(corrected)</span>}
                      </td>
                      <td className="px-4 py-3 font-semibold">{r.sgpa} / {r.cgpa}</td>
                      <td className="px-4 py-3">{r.totalCreditsEarned} / {r.totalCreditsRegistered} ({r.backlogs} backlogs)</td>
                      <td className="px-4 py-3">
                        <Badge variant={r.result === 'pass' ? 'success' : r.result === 'fail' ? 'danger' : 'warning'}>{r.result}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={STATUS_BADGE[r.status] || 'default'}>{r.status}</Badge>
                      </td>
                      <td className="px-4 py-3 text-right space-x-1.5">
                        <button
                          type="button"
                          onClick={() => setVersionsTargetId(r._id)}
                          className="btn-secondary text-xs px-2 py-1 inline-flex items-center gap-1"
                        >
                          <History size={12} /> Versions
                        </button>
                        {canApproveResults && isStrictExamBranch && ['approved', 'published'].includes(r.status) && (
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectTarget(r);
                              setCorrectReason('');
                            }}
                            className="btn-secondary text-xs px-2 py-1 inline-flex items-center gap-1 text-amber-700 border-amber-300"
                          >
                            <FileEdit size={12} /> Correct
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backlogs' && (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Course</th>
                <th className="px-4 py-3">Original Attempt</th>
                <th className="px-4 py-3">Attempts</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Cleared Grade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 text-xs">
              {backlogsLoading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Loading backlog register...</td></tr>
              ) : backlogsError ? (
                <tr><td colSpan={6} role="alert" className="px-4 py-8 text-center text-red-600">Failed to load backlog register.</td></tr>
              ) : backlogs.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No backlogs recorded yet.</td></tr>
              ) : (
                backlogs.map((b: any) => (
                  <tr key={b._id}>
                    <td className="px-4 py-3 font-medium">{b.studentId?.rollNumber || b.studentId?._id}</td>
                    <td className="px-4 py-3">{b.courseId?.code} — {b.courseId?.name}</td>
                    <td className="px-4 py-3">{b.originalExamType}</td>
                    <td className="px-4 py-3">{b.attempts}</td>
                    <td className="px-4 py-3">
                      <Badge variant={b.currentStatus === 'cleared' ? 'success' : 'warning'}>{b.currentStatus}</Badge>
                    </td>
                    <td className="px-4 py-3 font-semibold">{b.clearedGrade || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'analytics' && (
        <div className="space-y-4">
          {analyticsLoading ? (
            <div className="card p-6 text-xs text-gray-400 text-center">Loading session result analytics...</div>
          ) : analyticsError ? (
            <div role="alert" className="card p-6 border-red-200 bg-red-50 text-xs text-red-700 text-center">
              Failed to load result analytics for this session.
            </div>
          ) : analyticsData ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <StatCard label="Computed / Published" value={analyticsData.totalStudents} icon={Award} />
                <StatCard label="Overall Pass Rate" value={`${analyticsData.passPercent}%`} icon={CheckCircle2} color="bg-emerald-50 text-emerald-700" />
                <StatCard label="Average SGPA" value={analyticsData.avgSgpa} icon={BarChart3} color="bg-indigo-50 text-indigo-700" />
                <StatCard label="Published Count" value={analyticsData.statusBreakdown.published} icon={Send} color="bg-blue-50 text-blue-700" />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-gray-800 mb-3">SGPA Distribution Histogram</h3>
                  <div className="space-y-2.5">
                    {(() => {
                      const buckets = analyticsData.sgpaBuckets || [];
                      const maxCount = Math.max(1, ...buckets.map((b: any) => Number(b.count || 0)));
                      return buckets.map((b: any) => {
                        const cnt = Number(b.count || 0);
                        const widthPct = Math.round((cnt / maxCount) * 100);
                        return (
                          <div key={b.band} className="space-y-1 text-xs">
                            <div className="flex justify-between text-gray-700">
                              <span className="font-medium">{b.band}</span>
                              <span className="font-mono font-semibold text-indigo-700">{cnt}</span>
                            </div>
                            <div className="h-2.5 w-full bg-gray-100 rounded-full overflow-hidden">
                              <div className="h-full bg-indigo-600 rounded-full transition-all" style={{ width: `${widthPct}%` }} />
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                <div className="card p-4">
                  <h3 className="text-sm font-semibold text-gray-800 mb-3">Top Performers (Passed)</h3>
                  {(analyticsData.topPerformers || []).length === 0 ? (
                    <p className="text-xs text-gray-400 py-8 text-center">No passing results available yet.</p>
                  ) : (
                    <div className="space-y-2 text-xs">
                      {analyticsData.topPerformers.map((tp: any, i: number) => (
                        <div key={tp.studentId} className="p-2.5 rounded border border-gray-200 flex items-center justify-between">
                          <div>
                            <span className="font-bold text-indigo-700 mr-2">#{i + 1}</span>
                            <span className="font-semibold">{tp.rollNumber}</span> — {tp.name}
                          </div>
                          <div className="font-mono font-semibold text-emerald-700">SGPA {tp.sgpa} · CGPA {tp.cgpa}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="card overflow-hidden">
                <div className="px-4 py-3 bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-700">
                  Course-wise Pass / Fail Breakdown
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-gray-200 text-left text-gray-500 uppercase">
                      <th className="px-4 py-2">Course</th>
                      <th className="px-4 py-2">Appeared</th>
                      <th className="px-4 py-2">Passed</th>
                      <th className="px-4 py-2">Failed</th>
                      <th className="px-4 py-2">Absent</th>
                      <th className="px-4 py-2">Withheld / Malpractice</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {(analyticsData.courseBreakdown || []).map((c: any) => (
                      <tr key={c.courseId}>
                        <td className="px-4 py-2 font-medium">{c.code} — {c.name}</td>
                        <td className="px-4 py-2">{c.appeared}</td>
                        <td className="px-4 py-2 text-emerald-700 font-semibold">{c.passed}</td>
                        <td className="px-4 py-2 text-red-700">{c.failed}</td>
                        <td className="px-4 py-2">{c.absent}</td>
                        <td className="px-4 py-2">{c.withheld + c.malpractice}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="card p-6 text-xs text-gray-400 text-center">Select a session to load live result analytics.</div>
          )}
        </div>
      )}

      {/* Stage transition modal */}
      <Modal open={Boolean(transitionModal)} onClose={() => setTransitionModal(null)} title={transitionModal?.title || 'Confirm Result Action'}>
        <div className="space-y-3 text-xs">
          <p className="text-gray-600">
            Applies to eligible records in the selected session. Administrator overrides require an explicit audit reason (10–500 chars).
          </p>
          <div>
            <label className="label">Remarks / Audit Reason</label>
            <textarea className="input min-h-[80px]" value={transitionReason} onChange={(e) => setTransitionReason(e.target.value)} placeholder="Enter verification remarks, board decision, or approval/publication reason..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setTransitionModal(null)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={transitionMut.isPending} onClick={() => transitionMut.mutate()}>
              Confirm
            </button>
          </div>
        </div>
      </Modal>

      {/* ResultVersion history modal */}
      <Modal open={Boolean(versionsTargetId)} onClose={() => setVersionsTargetId(null)} title="Immutable ResultVersion History">
        <div className="space-y-3 text-xs max-h-[60vh] overflow-y-auto">
          {versionsLoading ? (
            <div className="text-gray-400">Loading result versions...</div>
          ) : versionsError ? (
            <div role="alert" className="p-3 rounded border border-red-200 bg-red-50 text-red-700">
              Failed to load result versions.
            </div>
          ) : versionsData ? (
            (versionsData.versions || []).map((v: any) => (
              <div key={v._id} className="p-3 rounded border border-gray-200 bg-gray-50/70 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-indigo-800">
                    Version v{v.version} {v.isCorrection ? '(Correction)' : '(Initial)'}
                  </div>
                  <Badge variant={STATUS_BADGE[v.status] || 'default'}>{v.status}</Badge>
                </div>
                <div className="text-gray-600">
                  Policy v{v.policyVersion} · SGPA <strong>{v.sgpa}</strong> · CGPA <strong>{v.cgpa}</strong> · Credits {v.totalCreditsEarned}/{v.totalCreditsRegistered}
                </div>
                {v.correctionReason && <div className="text-amber-800 bg-amber-50 p-1.5 rounded">Correction reason: {v.correctionReason}</div>}
                <div className="space-y-1">
                  {(v.courses || []).map((c: any) => (
                    <div key={c.courseCode} className="flex justify-between text-[11px] border-t border-gray-200 pt-1">
                      <span>{c.courseCode} — {c.courseName}</span>
                      <span className="font-mono">{c.internalMarks}+{c.externalMarks}={c.totalMarks} ({c.grade}, {c.gradePoints} GP)</span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          ) : (
            <div className="text-gray-400">No result versions found.</div>
          )}
        </div>
      </Modal>

      {/* Controlled Correction modal */}
      <Modal open={Boolean(correctTarget)} onClose={() => setCorrectTarget(null)} title="Issue Controlled Result Correction (v+1)">
        <div className="space-y-3 text-xs">
          <p className="text-gray-600">
            Recomputes this student&apos;s result from current verified/corrected marks, supersedes version v{correctTarget?.currentVersion || 1}, creates immutable v{(correctTarget?.currentVersion || 1) + 1}, and requires fresh approval &amp; republication.
          </p>
          <div>
            <label className="label">Correction Reason (10–500 chars required)</label>
            <textarea className="input min-h-[80px]" value={correctReason} onChange={(e) => setCorrectReason(e.target.value)} placeholder="Cite revaluation order, totaling fix, or approved board correction reference..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setCorrectTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary text-xs px-3 py-2"
              disabled={correctReason.trim().length < 10 || correctMut.isPending}
              onClick={() => correctMut.mutate()}
            >
              Create Version v{(correctTarget?.currentVersion || 1) + 1}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
