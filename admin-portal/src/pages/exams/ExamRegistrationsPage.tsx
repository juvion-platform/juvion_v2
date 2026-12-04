import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserCheck, Plus, History, CheckCircle, XCircle, Ban } from 'lucide-react';
import {
  listExamSessions,
  listSessionRegistrations,
  previewExamRegistrations,
  commitExamRegistrations,
  transitionSessionRegistration,
  getStudentAttemptHistory,
} from '../../services/exams';
import { listProgrammes, listDepartments, listCourseOfferings } from '../../services/academics';
import { listStudents } from '../../services/people';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import EntityPicker from '../../components/ui/EntityPicker';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

const ELIG_BADGE: Record<string, string> = {
  eligible: 'success',
  conditional: 'info',
  approved_exception: 'teal',
  pending_verification: 'warning',
  ineligible: 'danger',
};

const STATUS_BADGE: Record<string, string> = {
  registered: 'info',
  approved: 'success',
  rejected: 'danger',
  cancelled: 'default',
  appeared: 'teal',
};

const inp =
  'w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamRegistrationsPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [examSessionId, setExamSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [eligFilter, setEligFilter] = useState('');
  const [page, setPage] = useState(1);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkForm, setBulkForm] = useState({
    examSessionId: '',
    mode: 'cohort' as 'cohort' | 'individual' | 'backlog' | 'improvement',
    programmeId: '',
    departmentId: '',
    studentId: '',
    courseOfferingId: '',
    allowLateWindow: false,
  });
  const [previewData, setPreviewData] = useState<any>(null);

  const [attemptsStudent, setAttemptsStudent] = useState<{ id: string; label: string } | null>(null);

  const { data: sessionsData } = useQuery({
    queryKey: ['exam-sessions', 'dropdown'],
    queryFn: () => listExamSessions({ page: 1, limit: 50 }),
  });

  useEffect(() => {
    if (!examSessionId && sessionsData?.items?.length) {
      const openSess =
        sessionsData.items.find((s: any) => s.status === 'registration_open') || sessionsData.items[0];
      setExamSessionId(openSess._id);
      setBulkForm((p) => ({ ...p, examSessionId: openSess._id }));
    }
  }, [examSessionId, sessionsData]);

  const { data: progData } = useQuery({
    queryKey: ['academics', 'programmes', 'dropdown'],
    queryFn: () => listProgrammes(1, 50),
  });
  const { data: deptData } = useQuery({
    queryKey: ['academics', 'departments', 'dropdown'],
    queryFn: () => listDepartments(1, 50),
  });
  const selectedBulkSession = (sessionsData?.items || []).find((s: any) => s._id === bulkForm.examSessionId);
  const firstSessionSemId = selectedBulkSession?.semesterIds?.[0]?._id || selectedBulkSession?.semesterIds?.[0] || undefined;
  const { data: offeringsData } = useQuery({
    queryKey: ['academics', 'offerings', 'reg-modal', firstSessionSemId],
    enabled: bulkOpen && bulkForm.mode === 'individual',
    queryFn: () => listCourseOfferings(1, 100, firstSessionSemId),
  });

  function buildRegistrationPayload() {
    if (bulkForm.mode === 'individual') {
      if (bulkForm.courseOfferingId) {
        return {
          examSessionId: bulkForm.examSessionId,
          mode: 'individual' as const,
          entries: [
            {
              studentId: bulkForm.studentId,
              courseOfferingId: bulkForm.courseOfferingId,
              ...(firstSessionSemId ? { semesterId: String(firstSessionSemId) } : {}),
            },
          ],
          allowLateWindow: bulkForm.allowLateWindow,
        };
      }
      return {
        examSessionId: bulkForm.examSessionId,
        mode: 'individual' as const,
        studentIds: [bulkForm.studentId],
        allowLateWindow: bulkForm.allowLateWindow,
      };
    }
    return {
      examSessionId: bulkForm.examSessionId,
      mode: bulkForm.mode,
      ...(bulkForm.programmeId ? { programmeId: bulkForm.programmeId } : {}),
      ...(bulkForm.departmentId ? { departmentId: bulkForm.departmentId } : {}),
      allowLateWindow: bulkForm.allowLateWindow,
    };
  }

  const { data, isLoading } = useQuery({
    queryKey: ['exam-registrations', examSessionId, statusFilter, eligFilter, page],
    queryFn: () =>
      listSessionRegistrations({
        examSessionId: examSessionId || undefined,
        status: statusFilter || undefined,
        eligibilityStatus: eligFilter || undefined,
        page,
        limit: 25,
      }),
  });

  const { data: attemptsData, isLoading: attemptsLoading } = useQuery({
    queryKey: ['exam-student-attempts', attemptsStudent?.id],
    enabled: Boolean(attemptsStudent?.id),
    queryFn: () => getStudentAttemptHistory(attemptsStudent!.id),
  });

  const previewMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => previewExamRegistrations(buildRegistrationPayload()),
    onSuccess: (res) => setPreviewData(res),
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Preview failed'),
  });

  const commitMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => commitExamRegistrations(buildRegistrationPayload()),
    onSuccess: (res: any) => {
      toast.success(
        `Committed ${res.createdCount ?? 0} created, ${res.reactivatedCount ?? 0} reactivated, ${res.skippedCount ?? 0} skipped`,
      );
      setBulkOpen(false);
      setPreviewData(null);
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Commit failed'),
  });

  const transMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({
      id,
      action,
      reason,
      countsTowardAttemptLimit,
    }: {
      id: string;
      action: 'approve' | 'reject' | 'cancel';
      reason?: string;
      countsTowardAttemptLimit?: boolean;
    }) => transitionSessionRegistration(id, { action, reason, countsTowardAttemptLimit }),
    onSuccess: () => {
      toast.success('Registration status updated');
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Transition failed'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <UserCheck size={22} className="text-indigo-600" /> Examination Registrations
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Session-scoped candidate registration across Regular, Supplementary, and Improvement cohorts with atomic attempt tracking.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setPreviewData(null);
              setBulkForm((f) => ({ ...f, examSessionId: examSessionId || f.examSessionId }));
              setBulkOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700"
          >
            <Plus size={14} /> Preview &amp; Commit Registrations
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 flex flex-wrap gap-3 items-center shadow-sm">
        <select
          aria-label="Session"
          value={examSessionId}
          onChange={(e) => {
            setExamSessionId(e.target.value);
            setPage(1);
          }}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Examination Sessions</option>
          {(sessionsData?.items || []).map((s: any) => (
            <option key={s._id} value={s._id}>
              {s.code} ({s.examType}) — {s.status.replace('_', ' ')}
            </option>
          ))}
        </select>

        <select
          aria-label="Registration Status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Statuses</option>
          <option value="registered">Registered</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="cancelled">Cancelled</option>
        </select>

        <select
          aria-label="Eligibility Status"
          value={eligFilter}
          onChange={(e) => {
            setEligFilter(e.target.value);
            setPage(1);
          }}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Eligibility States</option>
          <option value="eligible">Eligible</option>
          <option value="conditional">Conditional</option>
          <option value="approved_exception">Approved Exception</option>
          <option value="pending_verification">Pending Verification</option>
          <option value="ineligible">Ineligible</option>
        </select>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <DataTable
          loading={isLoading}
          data={data?.items || []}
          rowKey={(r: any) => r._id}
          emptyMessage="No registration records match the current filters."
          columns={[
            {
              key: 'student',
              label: 'Student',
              render: (r: any) => (
                <div>
                  <div className="font-medium text-navy">{r.studentId?.personId?.name || 'Student'}</div>
                  <div className="text-[11px] font-mono text-gray-500">{r.studentId?.rollNumber || '—'}</div>
                </div>
              ),
            },
            {
              key: 'course',
              label: 'Course',
              render: (r: any) => (
                <div>
                  <div className="text-xs font-medium text-gray-800">{r.courseId?.code || 'Course'}</div>
                  <div className="text-[11px] text-gray-500 line-clamp-1">{r.courseId?.name || '—'}</div>
                </div>
              ),
            },
            {
              key: 'attempt',
              label: 'Attempt / Type',
              render: (r: any) => (
                <div className="text-xs">
                  <span className="font-semibold text-navy">#{r.attemptNumber ?? 1}</span> ·{' '}
                  <span className="capitalize text-gray-600">{r.examType}</span>
                </div>
              ),
            },
            {
              key: 'eligibility',
              label: 'Eligibility',
              render: (r: any) => (
                <Badge variant={ELIG_BADGE[r.eligibilityStatus || 'pending_verification'] || 'default'}>
                  {(r.eligibilityStatus || (r.isEligible ? 'eligible' : 'pending')).replace('_', ' ')}
                </Badge>
              ),
            },
            {
              key: 'feeClearance',
              label: 'Fee Status',
              render: (r: any) => (
                <Badge variant={r.feeClearanceStatus === 'cleared' ? 'success' : r.feeClearanceStatus === 'waived' ? 'teal' : 'warning'}>
                  {r.feeClearanceStatus || 'pending'}
                </Badge>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (r: any) => <Badge variant={STATUS_BADGE[r.status] || 'default'}>{r.status}</Badge>,
            },
            {
              key: 'actions',
              label: 'Actions',
              className: 'whitespace-nowrap',
              render: (r: any) => {
                const sid = String(r.studentId?._id || r.studentId);
                const sLabel = `${r.studentId?.rollNumber || ''} ${r.studentId?.personId?.name || 'Student'}`.trim();
                return (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setAttemptsStudent({ id: sid, label: sLabel })}
                      className="p-1 text-gray-600 hover:bg-gray-100 rounded"
                      title="Attempt History"
                    >
                      <History size={14} />
                    </button>
                    {canApprove && r.status === 'registered' && (
                      <button
                        type="button"
                        onClick={() => transMut.mutate({ id: r._id, action: 'approve' })}
                        className="p-1 text-emerald-700 hover:bg-emerald-50 rounded"
                        title="Approve Registration"
                      >
                        <CheckCircle size={14} />
                      </button>
                    )}
                    {canUpdate && ['registered', 'approved'].includes(r.status) && (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await confirmAction({
                              title: 'Reject Registration?',
                              message: `Reject ${sLabel}'s registration for ${r.courseId?.code || 'course'}?`,
                              confirmLabel: 'Reject',
                              tone: 'danger',
                            });
                            if (ok.confirmed) transMut.mutate({ id: r._id, action: 'reject', reason: 'Rejected by Examination Cell' });
                          }}
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                          title="Reject"
                        >
                          <XCircle size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await confirmAction({
                              title: 'Cancel Registration?',
                              message: 'Cancelling releases this attempt counter slot unless counted.',
                              confirmLabel: 'Cancel Registration',
                              tone: 'danger',
                            });
                            if (ok.confirmed) {
                              transMut.mutate({
                                id: r._id,
                                action: 'cancel',
                                reason: 'Cancelled before hall ticket issuance',
                                countsTowardAttemptLimit: false,
                              });
                            }
                          }}
                          className="p-1 text-amber-700 hover:bg-amber-50 rounded"
                          title="Cancel"
                        >
                          <Ban size={14} />
                        </button>
                      </>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
        {data && (
          <div className="mt-3">
            <Pagination page={page} pages={data.pages || 1} total={data.total || 0} onPageChange={setPage} />
          </div>
        )}
      </div>

      {/* Bulk Preview & Commit Modal */}
      <Modal
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Session Candidate Registration (Preview & Commit)"
        widthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Session *</label>
              <select
                value={bulkForm.examSessionId}
                onChange={(e) => {
                  setBulkForm({ ...bulkForm, examSessionId: e.target.value });
                  setPreviewData(null);
                }}
                className={inp}
              >
                <option value="">Select session</option>
                {(sessionsData?.items || []).map((s: any) => (
                  <option key={s._id} value={s._id}>
                    {s.code} ({s.examType})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Candidate Source Mode</label>
              <select
                value={bulkForm.mode}
                onChange={(e) => {
                  setBulkForm({ ...bulkForm, mode: e.target.value as any, studentId: '', courseOfferingId: '' });
                  setPreviewData(null);
                }}
                className={inp}
              >
                <option value="cohort">Cohort Enrollments (Regular)</option>
                <option value="individual">Individual Student / Course</option>
                <option value="backlog">Un-cleared Backlogs (Supplementary)</option>
                <option value="improvement">Passed Grades (Improvement)</option>
              </select>
            </div>
            {bulkForm.mode === 'individual' ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Student *</label>
                  <EntityPicker
                    id="individual-student-picker"
                    queryKey={['exam-reg', 'students']}
                    fetcher={(s) => listStudents(1, 25, undefined, s)}
                    value={bulkForm.studentId}
                    onChange={(id) => {
                      setBulkForm((p) => ({ ...p, studentId: id }));
                      setPreviewData(null);
                    }}
                    getId={(st: any) => st._id}
                    getLabel={(st: any) => `${st.rollNumber || ''} — ${st.person?.name || 'Student'}`.replace(/^ — /, '')}
                    getHint={(st: any) => st.programme?.code}
                    placeholder="Search roll no. or name…"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">Course / Offering (Optional)</label>
                  <select
                    aria-label="Course Offering"
                    value={bulkForm.courseOfferingId}
                    onChange={(e) => {
                      setBulkForm((p) => ({ ...p, courseOfferingId: e.target.value }));
                      setPreviewData(null);
                    }}
                    className={inp}
                  >
                    <option value="">All Eligible Session Courses</option>
                    {(offeringsData?.items || []).map((o: any) => (
                      <option key={o._id} value={o._id}>
                        {o.courseId?.code || o.course?.code || 'COURSE'} — {o.courseId?.name || o.course?.name || o._id}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : (
              <>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Programme (Optional)</label>
              <select
                value={bulkForm.programmeId}
                onChange={(e) => setBulkForm({ ...bulkForm, programmeId: e.target.value })}
                className={inp}
              >
                <option value="">All Programmes in Session</option>
                {(progData?.items || []).map((p: any) => (
                  <option key={p._id} value={p._id}>
                    {p.code} — {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Department (Optional)</label>
              <select
                value={bulkForm.departmentId}
                onChange={(e) => setBulkForm({ ...bulkForm, departmentId: e.target.value })}
                className={inp}
              >
                <option value="">All Departments</option>
                {(deptData?.items || []).map((d: any) => (
                  <option key={d._id} value={d._id}>
                    {d.code} — {d.name}
                  </option>
                ))}
              </select>
            </div>
              </>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-gray-700">
            <input
              type="checkbox"
              checked={bulkForm.allowLateWindow}
              onChange={(e) => setBulkForm({ ...bulkForm, allowLateWindow: e.target.checked })}
            />
            Include late registration window (when policy permits late fee window)
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => previewMut.mutate()}
              disabled={!bulkForm.examSessionId || (bulkForm.mode === 'individual' && !bulkForm.studentId) || previewMut.isPending}
              className="px-3.5 py-1.5 border border-primary-600 text-primary-700 rounded-lg text-xs font-medium hover:bg-primary-50 disabled:opacity-50"
            >
              {previewMut.isPending ? 'Evaluating Candidates...' : 'Preview Candidates'}
            </button>
            {previewData && (
              <button
                type="button"
                onClick={() => commitMut.mutate()}
                disabled={commitMut.isPending || (previewData.summary?.ready ?? 0) === 0}
                className="px-4 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
              >
                {commitMut.isPending ? 'Committing...' : `Commit ${previewData.summary?.ready ?? 0} New Registration(s)`}
              </button>
            )}
          </div>

          {previewData && (
            <div className="border border-gray-200 rounded-lg p-3 bg-gray-50 space-y-2">
              <div className="text-xs font-medium text-navy">
                Preview Summary: {previewData.summary?.total ?? 0} matched ·{' '}
                <span className="text-emerald-700">{previewData.summary?.ready ?? 0} ready</span> ·{' '}
                <span className="text-amber-700">{previewData.summary?.alreadyRegistered ?? 0} already registered</span> ·{' '}
                <span className="text-rose-700">{previewData.summary?.blocked ?? 0} blocked</span>
              </div>
              <div className="max-h-60 overflow-y-auto bg-white border border-gray-200 rounded">
                <table className="w-full text-xs">
                  <thead className="bg-gray-100 text-gray-600">
                    <tr>
                      <th className="text-left px-2.5 py-1.5">Roll No</th>
                      <th className="text-left px-2.5 py-1.5">Student</th>
                      <th className="text-left px-2.5 py-1.5">Course</th>
                      <th className="text-left px-2.5 py-1.5">Next Attempt #</th>
                      <th className="text-left px-2.5 py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(previewData.rows || []).slice(0, 40).map((it: any, idx: number) => (
                      <tr key={idx} className="border-t border-gray-100">
                        <td className="px-2.5 py-1 font-mono">{it.rollNumber || '—'}</td>
                        <td className="px-2.5 py-1">{it.studentName || '—'}</td>
                        <td className="px-2.5 py-1">
                          {it.courseCode} — {it.courseName}
                        </td>
                        <td className="px-2.5 py-1">#{it.attemptNumber ?? 1}</td>
                        <td className="px-2.5 py-1">
                          <Badge
                            variant={
                              it.action === 'already_registered'
                                ? 'default'
                                : it.action === 'blocked'
                                  ? 'danger'
                                  : 'success'
                            }
                          >
                            {it.action === 'already_registered'
                              ? 'already registered'
                              : it.action === 'blocked'
                                ? it.blockReason || 'blocked'
                                : it.action}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Attempt History Modal */}
      <Modal
        open={Boolean(attemptsStudent)}
        onClose={() => setAttemptsStudent(null)}
        title={`Attempt History — ${attemptsStudent?.label || ''}`}
        widthClass="max-w-2xl"
      >
        {attemptsLoading ? (
          <div className="py-6 text-center text-xs text-gray-500">Loading attempt history...</div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2 max-h-80 overflow-y-auto">
              {(attemptsData?.registrations || []).map((reg: any) => (
                <div key={reg._id} className="border border-gray-200 rounded-lg p-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-navy">
                      {reg.courseId?.code || 'Course'} — {reg.courseId?.name || ''}
                    </div>
                    <div className="text-gray-500 mt-0.5">
                      Session: {reg.examSessionId?.code || 'Legacy'} · Type: {reg.examType} · Attempt #{reg.attemptNumber ?? 1}
                    </div>
                  </div>
                  <Badge variant={STATUS_BADGE[reg.status] || 'default'}>{reg.status}</Badge>
                </div>
              ))}
              {(!attemptsData?.registrations || attemptsData.registrations.length === 0) && (
                <div className="text-gray-500 text-center py-4">No recorded attempts.</div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
