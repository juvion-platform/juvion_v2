import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Play, Award, FileCheck2, CheckCircle, XCircle, Plus } from 'lucide-react';
import {
  listExamSessions,
  listSessionRegistrations,
  verifySessionEligibility,
  grantRegistrationException,
  listCondonationRequests,
  submitSessionCondonation,
  reviewSessionCondonation,
} from '../../services/exams';
import { listCourseOfferings, listSemesters } from '../../services/academics';
import { listStudents } from '../../services/people';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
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

const COND_BADGE: Record<string, string> = {
  submitted: 'warning',
  under_review: 'info',
  approved: 'success',
  rejected: 'danger',
};

const inp =
  'w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamEligibilityPage() {
  const qc = useQueryClient();
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');
  const canCreate = usePermission('academics', 'create', 'exams');

  const [tab, setTab] = useState<'eligibility' | 'condonation'>('eligibility');
  const [examSessionId, setExamSessionId] = useState('');
  const [eligFilter, setEligFilter] = useState('');
  const [page, setPage] = useState(1);

  const [condOpen, setCondOpen] = useState(false);
  const [condForm, setCondForm] = useState({
    examSessionId: '',
    studentId: '',
    courseOfferingId: '',
    semesterId: '',
    reason: 'medical' as 'medical' | 'od' | 'family_emergency' | 'other',
    description: '',
    classesRequested: 3,
  });

  const { data: sessionsData } = useQuery({
    queryKey: ['exam-sessions', 'dropdown'],
    queryFn: () => listExamSessions({ page: 1, limit: 50 }),
  });

  useEffect(() => {
    if (!examSessionId && sessionsData?.items?.length) {
      const s = sessionsData.items.find((x: any) => x.status === 'registration_open') || sessionsData.items[0];
      setExamSessionId(s._id);
      setCondForm((f) => ({ ...f, examSessionId: s._id, semesterId: s.semesterIds?.[0]?._id || s.semesterIds?.[0] || '' }));
    }
  }, [examSessionId, sessionsData]);

  const { data: regData, isLoading: regLoading } = useQuery({
    queryKey: ['exam-registrations', 'eligibility-tab', examSessionId, eligFilter, page],
    enabled: tab === 'eligibility',
    queryFn: () =>
      listSessionRegistrations({
        examSessionId: examSessionId || undefined,
        eligibilityStatus: eligFilter || undefined,
        page,
        limit: 25,
      }),
  });

  const { data: condData, isLoading: condLoading } = useQuery({
    queryKey: ['condonation-requests', examSessionId, page],
    enabled: tab === 'condonation',
    queryFn: () => listCondonationRequests({ examSessionId: examSessionId || undefined, page, limit: 25 }),
  });

  const { data: stuData } = useQuery({ queryKey: ['academics', 'students', 'dd'], enabled: condOpen, queryFn: () => listStudents(1, 50) });
  const { data: offData } = useQuery({ queryKey: ['academics', 'offerings', 'dd'], enabled: condOpen, queryFn: () => listCourseOfferings(1, 50) });
  const { data: semData } = useQuery({ queryKey: ['academics', 'semesters', 'dd'], enabled: condOpen, queryFn: () => listSemesters(1, 50) });

  const verifyMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => verifySessionEligibility({ examSessionId }),
    onSuccess: (res: any) => {
      toast.success(
        `Evaluated ${res.summary?.total ?? 0} registrations · Eligible: ${res.summary?.eligible ?? 0}, Ineligible: ${res.summary?.ineligible ?? 0}`,
      );
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Eligibility verification failed'),
  });

  const exceptionMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ registrationId, reason }: { registrationId: string; reason: string }) =>
      grantRegistrationException(registrationId, reason),
    onSuccess: () => {
      toast.success('Eligibility exception granted by authorized approver');
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to grant exception'),
  });

  const submitCondMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => submitSessionCondonation(condForm),
    onSuccess: () => {
      toast.success('Condonation request submitted');
      setCondOpen(false);
      qc.invalidateQueries({ queryKey: ['condonation-requests'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to submit condonation request'),
  });

  const reviewCondMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, decision, reviewRemarks }: { id: string; decision: 'approved' | 'rejected'; reviewRemarks?: string }) =>
      reviewSessionCondonation(id, { decision, reviewRemarks }),
    onSuccess: () => {
      toast.success('Condonation decision recorded (factual classroom attendance preserved)');
      qc.invalidateQueries({ queryKey: ['condonation-requests'] });
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Condonation review failed'),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <ShieldCheck size={22} className="text-indigo-600" /> Eligibility &amp; Condonation
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Evaluate pinned-policy attendance, fee clearance, and attempt rules without altering factual classroom attendance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tab === 'eligibility' && canUpdate && examSessionId && (
            <button
              type="button"
              onClick={() => verifyMut.mutate()}
              disabled={verifyMut.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
            >
              <Play size={13} /> {verifyMut.isPending ? 'Verifying...' : 'Run Session Eligibility Check'}
            </button>
          )}
          {tab === 'condonation' && canCreate && (
            <button
              type="button"
              onClick={() => setCondOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700"
            >
              <Plus size={14} /> Submit Condonation
            </button>
          )}
        </div>
      </div>

      {/* Tabs + Filters */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-1.5 bg-gray-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setTab('eligibility');
              setPage(1);
            }}
            className={`px-3 py-1 rounded-md text-xs font-medium ${tab === 'eligibility' ? 'bg-white text-navy shadow-sm' : 'text-gray-600'}`}
          >
            Session Eligibility Matrix
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('condonation');
              setPage(1);
            }}
            className={`px-3 py-1 rounded-md text-xs font-medium ${tab === 'condonation' ? 'bg-white text-navy shadow-sm' : 'text-gray-600'}`}
          >
            Condonation Requests
          </button>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Session"
            value={examSessionId}
            onChange={(e) => {
              setExamSessionId(e.target.value);
              setPage(1);
            }}
            className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
          >
            <option value="">All Sessions</option>
            {(sessionsData?.items || []).map((s: any) => (
              <option key={s._id} value={s._id}>
                {s.code} ({s.examType})
              </option>
            ))}
          </select>

          {tab === 'eligibility' && (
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
              <option value="conditional">Conditional (Condonation)</option>
              <option value="approved_exception">Approved Exception</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="ineligible">Ineligible</option>
            </select>
          )}
        </div>
      </div>

      {tab === 'eligibility' ? (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <DataTable
            loading={regLoading}
            data={regData?.items || []}
            rowKey={(r: any) => r._id}
            emptyMessage="No registrations found for this session."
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
                  <span className="text-xs font-medium text-gray-800">
                    {r.courseId?.code || 'Course'} — {r.courseId?.name || ''}
                  </span>
                ),
              },
              {
                key: 'status',
                label: 'Eligibility Status',
                render: (r: any) => (
                  <Badge variant={ELIG_BADGE[r.eligibilityStatus || 'pending_verification'] || 'default'}>
                    {(r.eligibilityStatus || 'pending verification').replace('_', ' ')}
                  </Badge>
                ),
              },
              {
                key: 'reasons',
                label: 'Evaluation Notes',
                className: 'max-w-[340px]',
                render: (r: any) => (
                  <div className="text-xs text-gray-600">
                    {(r.eligibilityReasons || []).length > 0 ? r.eligibilityReasons.join('; ') : 'All policy criteria satisfied'}
                  </div>
                ),
              },
              {
                key: 'actions',
                label: 'Exception',
                render: (r: any) =>
                  canApprove && r.eligibilityStatus !== 'eligible' && r.eligibilityStatus !== 'approved_exception' ? (
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirmAction({
                          title: 'Grant Attendance / Eligibility Exception?',
                          message:
                            'Principal/Admin exception overrides attendance blocks ONLY (never bypasses academic eligibility, attempt caps, or unpaid fees).',
                          confirmLabel: 'Grant Exception',
                          tone: 'primary',
                        });
                        if (ok.confirmed) {
                          exceptionMut.mutate({
                            registrationId: r._id,
                            reason: 'Approved institutional eligibility exception by Principal',
                          });
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-teal-50 text-teal-700 border border-teal-200 rounded hover:bg-teal-100"
                    >
                      <Award size={12} /> Grant Exception
                    </button>
                  ) : null,
              },
            ]}
          />
          {regData && (
            <div className="mt-3">
              <Pagination page={page} pages={regData.pages || 1} total={regData.total || 0} onPageChange={setPage} />
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center gap-2 text-xs text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
            <FileCheck2 size={14} /> Factual classroom attendance summaries remain immutable — approved condonations unlock conditional exam eligibility after condonation fee clearance.
          </div>
          <DataTable
            loading={condLoading}
            data={condData?.items || []}
            rowKey={(r: any) => r._id}
            emptyMessage="No condonation requests found."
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
                key: 'reason',
                label: 'Reason & Description',
                render: (r: any) => (
                  <div>
                    <Badge variant="info"><span className="capitalize">{r.reason}</span></Badge>
                    <div className="text-xs text-gray-600 mt-1 line-clamp-1">{r.description}</div>
                  </div>
                ),
              },
              {
                key: 'attendance',
                label: 'Factual Attendance / Requested',
                render: (r: any) => (
                  <span className="text-xs font-mono text-gray-700">
                    {r.attendancePercentAtRequest !== undefined ? `${r.attendancePercentAtRequest}%` : '—'} · +{r.classesRequested} cls
                  </span>
                ),
              },
              {
                key: 'status',
                label: 'Decision',
                render: (r: any) => <Badge variant={COND_BADGE[r.status] || 'default'}>{r.status}</Badge>,
              },
              {
                key: 'actions',
                label: 'Approval (Principal / Admin)',
                render: (r: any) =>
                  canApprove && ['submitted', 'under_review'].includes(r.status) ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => reviewCondMut.mutate({ id: r._id, decision: 'approved', reviewRemarks: 'Approved after document verification' })}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-emerald-600 text-white rounded hover:bg-emerald-700"
                      >
                        <CheckCircle size={12} /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => reviewCondMut.mutate({ id: r._id, decision: 'rejected', reviewRemarks: 'Insufficient supporting evidence' })}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-rose-300 text-rose-700 rounded hover:bg-rose-50"
                      >
                        <XCircle size={12} /> Reject
                      </button>
                    </div>
                  ) : null,
              },
            ]}
          />
          {condData && (
            <Pagination page={page} pages={condData.pages || 1} total={condData.total || 0} onPageChange={setPage} />
          )}
        </div>
      )}

      <Modal open={condOpen} onClose={() => setCondOpen(false)} title="Submit Attendance Condonation Request" widthClass="max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitCondMut.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Examination Session *</label>
              <select
                required
                value={condForm.examSessionId}
                onChange={(e) => setCondForm({ ...condForm, examSessionId: e.target.value })}
                className={inp}
              >
                <option value="">Select session</option>
                {(sessionsData?.items || []).map((s: any) => (
                  <option key={s._id} value={s._id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Student *</label>
              <select
                required
                value={condForm.studentId}
                onChange={(e) => setCondForm({ ...condForm, studentId: e.target.value })}
                className={inp}
              >
                <option value="">Select student</option>
                {(stuData?.items || []).map((st: any) => (
                  <option key={st._id} value={st._id}>
                    {st.rollNumber} — {st.personId?.name || 'Student'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Course Offering *</label>
              <select
                required
                value={condForm.courseOfferingId}
                onChange={(e) => setCondForm({ ...condForm, courseOfferingId: e.target.value })}
                className={inp}
              >
                <option value="">Select course offering</option>
                {(offData?.items || []).map((o: any) => (
                  <option key={o._id} value={o._id}>
                    {o.courseId?.code || 'Course'} — {o.courseId?.name || String(o._id).slice(-6)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Semester *</label>
              <select
                required
                value={condForm.semesterId}
                onChange={(e) => setCondForm({ ...condForm, semesterId: e.target.value })}
                className={inp}
              >
                <option value="">Select semester</option>
                {(semData?.items || []).map((sem: any) => (
                  <option key={sem._id} value={sem._id}>
                    Sem {sem.number} ({sem.year})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Category *</label>
              <select
                value={condForm.reason}
                onChange={(e) => setCondForm({ ...condForm, reason: e.target.value as any })}
                className={inp}
              >
                <option value="medical">Medical</option>
                <option value="od">On-Duty / Academic Event</option>
                <option value="family_emergency">Family Emergency</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Classes Requested *</label>
              <input
                type="number"
                min={1}
                max={30}
                required
                value={condForm.classesRequested}
                onChange={(e) => setCondForm({ ...condForm, classesRequested: Number(e.target.value) })}
                className={inp}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Description / Justification *</label>
            <textarea
              required
              rows={3}
              value={condForm.description}
              onChange={(e) => setCondForm({ ...condForm, description: e.target.value })}
              className={inp}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCondOpen(false)} className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitCondMut.isPending}
              className="px-4 py-1.5 text-xs bg-primary-600 text-white rounded-lg font-medium hover:bg-primary-700"
            >
              {submitCondMut.isPending ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
