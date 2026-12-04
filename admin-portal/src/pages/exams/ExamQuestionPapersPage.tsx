import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FileLock2,
  Plus,
  Upload,
  Send,
  ShieldCheck,
  CheckCircle2,
  Download,
  History,
  AlertTriangle,
} from 'lucide-react';
import {
  listExamSessions,
  listQuestionPapers,
  listExamEvaluators,
  listQuestionPaperBlueprints,
  createQuestionPaper,
  uploadQuestionPaperFile,
  submitQuestionPaper,
  scrutinizeQuestionPaper,
  moderateQuestionPaper,
  approveQuestionPaper,
  releaseQuestionPaper,
  downloadQuestionPaperFile,
  getQuestionPaperAuditLogs,
} from '../../services/exams';
import { listCourses } from '../../services/academics';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { toast } from '../../stores/toastStore';

const STATUS_BADGE: Record<string, 'default' | 'info' | 'warning' | 'success' | 'danger'> = {
  draft: 'default',
  submitted: 'info',
  scrutiny_requested: 'warning',
  scrutiny_approved: 'info',
  moderated: 'warning',
  approved: 'success',
  released: 'success',
  archived: 'default',
};

export default function ExamQuestionPapersPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [sessionId, setSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [uploadTarget, setUploadTarget] = useState<any | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [actionModal, setActionModal] = useState<{ qp: any; mode: 'scrutinize' | 'moderate' | 'release' } | null>(null);
  const [remarks, setRemarks] = useState('');
  const [scrutinyDecision, setScrutinyDecision] = useState<'approve' | 'request_changes'>('approve');
  const [emergencyReplace, setEmergencyReplace] = useState(false);
  const [auditTargetId, setAuditTargetId] = useState<string | null>(null);

  const [form, setForm] = useState({
    examSessionId: '',
    courseId: '',
    questionPaperSchemaId: '',
    title: '',
    setCode: 'A',
    maxMarks: 70,
    durationMinutes: 180,
    setterEvaluatorId: '',
    setterName: '',
    confidentialNotes: '',
  });

  const { data: sessionsData } = useQuery({ queryKey: ['exam-sessions-qp'], queryFn: () => listExamSessions({ limit: 100 }) });
  const { data: coursesData } = useQuery({ queryKey: ['exam-courses-qp'], queryFn: () => listCourses(1, 200) });
  const { data: evaluatorsData } = useQuery({ queryKey: ['exam-evaluators-qp'], queryFn: listExamEvaluators });
  const { data: blueprintsData } = useQuery({ queryKey: ['exam-qp-blueprints'], queryFn: listQuestionPaperBlueprints });

  const { data, isLoading, error } = useQuery({
    queryKey: ['exam-question-papers', sessionId, statusFilter],
    queryFn: () => listQuestionPapers({ examSessionId: sessionId || undefined, status: statusFilter || undefined }),
  });

  const { data: auditData } = useQuery({
    queryKey: ['exam-qp-audit', auditTargetId],
    enabled: Boolean(auditTargetId),
    queryFn: () => getQuestionPaperAuditLogs(auditTargetId!),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['exam-question-papers'] });
    qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
  };

  const createMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      createQuestionPaper({
        examSessionId: form.examSessionId || sessionId,
        courseId: form.courseId,
        questionPaperSchemaId: form.questionPaperSchemaId || undefined,
        title: form.title,
        setCode: form.setCode || 'A',
        maxMarks: Number(form.maxMarks),
        durationMinutes: Number(form.durationMinutes),
        setterEvaluatorId: form.setterEvaluatorId || undefined,
        setterName: form.setterName || undefined,
        confidentialNotes: form.confidentialNotes || undefined,
      }),
    onSuccess: () => {
      toast.success('Confidential question paper assignment created');
      setCreateOpen(false);
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to create question paper assignment'),
  });

  const uploadMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => uploadQuestionPaperFile(uploadTarget._id, selectedFile!),
    onSuccess: () => {
      toast.success('Confidential paper encrypted & stored privately');
      setUploadTarget(null);
      setSelectedFile(null);
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to upload question paper'),
  });

  const submitMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (qpId: string) => submitQuestionPaper(qpId, 'Submitted for scrutiny'),
    onSuccess: () => {
      toast.success('Question paper submitted for scrutiny');
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to submit paper'),
  });

  const workflowMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: async () => {
      if (!actionModal) return;
      const { qp, mode } = actionModal;
      if (mode === 'scrutinize') return scrutinizeQuestionPaper(qp._id, scrutinyDecision, remarks);
      if (mode === 'moderate') return moderateQuestionPaper(qp._id, remarks);
      return releaseQuestionPaper(qp._id, {
        emergencyReplace,
        emergencyReason: emergencyReplace ? remarks : undefined,
      });
    },
    onSuccess: () => {
      toast.success('Question paper workflow updated');
      setActionModal(null);
      setRemarks('');
      setEmergencyReplace(false);
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Workflow transition failed'),
  });

  const approveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (qpId: string) => approveQuestionPaper(qpId, 'Approved by Examination Approval Authority'),
    onSuccess: () => {
      toast.success('Question paper approved');
      refresh();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Approval failed'),
  });

  const handleDownload = async (qp: any) => {
    try {
      const blob = await downloadQuestionPaperFile(qp._id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = qp.fileName || `QP-${qp.setCode}-v${qp.version}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Confidential download decrypted & logged in audit trail');
      qc.invalidateQueries({ queryKey: ['exam-qp-audit', qp._id] });
    } catch (e: any) {
      toast.error(e?.response?.data?.error || 'Unable to download confidential file');
    }
  };

  const sessions = sessionsData?.items || [];
  const courses = coursesData?.items || [];
  const evaluators = evaluatorsData?.items || [];
  const blueprints = blueprintsData?.items || [];
  const papers = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <FileLock2 size={22} className="text-primary-600" />
            Confidential Question Paper Vault
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Encrypted set management (Setter → Scrutiny → Moderation → Approval → Controlled Release) with strict access logging.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => {
              setForm((prev) => ({ ...prev, examSessionId: sessionId || sessions[0]?._id || '' }));
              setCreateOpen(true);
            }}
            className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5"
          >
            <Plus size={14} /> Assign Paper Set
          </button>
        )}
      </div>

      <div className="card p-4 flex flex-wrap gap-3 items-center">
        <select className="input w-72" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          <option value="">All Examination Sessions</option>
          {sessions.map((s: any) => (
            <option key={s._id} value={s._id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>
        <select className="input w-48" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All Statuses</option>
          {Object.keys(STATUS_BADGE).map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="card p-4 border-red-200 bg-red-50 text-red-700 text-sm flex items-center gap-2">
          <AlertTriangle size={16} /> {(error as any)?.response?.data?.error || 'Failed to load question papers'}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                <th className="px-4 py-3">Paper / Set</th>
                <th className="px-4 py-3">Session &amp; Course</th>
                <th className="px-4 py-3">Setter</th>
                <th className="px-4 py-3">Binary File</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-400">
                    Loading confidential vault records...
                  </td>
                </tr>
              ) : papers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-400">
                    No question paper sets assigned yet for the selected filter.
                  </td>
                </tr>
              ) : (
                papers.map((qp: any) => (
                  <tr key={qp._id} className="hover:bg-gray-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-gray-900">{qp.title}</div>
                      <div className="text-xs text-gray-500">
                        Set {qp.setCode} · v{qp.version} · Max {qp.maxMarks} ({qp.durationMinutes} min)
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-700">
                      <div className="font-medium">{qp.courseId?.code || 'Course'} — {qp.courseId?.name}</div>
                      <div className="text-gray-500">{qp.examSessionId?.code}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-700">{qp.setterName}</td>
                    <td className="px-4 py-3 text-xs">
                      {qp.fileName ? (
                        <div>
                          <div className="font-medium text-emerald-700">{qp.fileName}</div>
                          <div className="text-gray-400">{qp.storageProvider === 's3' ? 'SSE-S3' : 'AES-256-GCM'} · {Math.max(1, Math.round((qp.fileSizeBytes || 0) / 1024))} KB</div>
                        </div>
                      ) : (
                        <span className="text-amber-600">No binary uploaded</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={STATUS_BADGE[qp.status] || 'default'}>{qp.status}</Badge>
                      {qp.isSelectedRelease && <div className="text-[11px] text-emerald-600 font-semibold mt-0.5">Active Release</div>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex flex-wrap gap-1.5 justify-end">
                        {['draft', 'scrutiny_requested'].includes(qp.status) && (canCreate || canUpdate) && (
                          <button type="button" onClick={() => setUploadTarget(qp)} className="btn-secondary text-xs px-2 py-1 flex items-center gap-1">
                            <Upload size={12} /> Upload
                          </button>
                        )}
                        {['draft', 'scrutiny_requested'].includes(qp.status) && qp.fileName && canUpdate && (
                          <button type="button" onClick={() => submitMut.mutate(qp._id)} className="btn-secondary text-xs px-2 py-1 flex items-center gap-1">
                            <Send size={12} /> Submit
                          </button>
                        )}
                        {qp.status === 'submitted' && canUpdate && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionModal({ qp, mode: 'scrutinize' });
                              setScrutinyDecision('approve');
                              setRemarks('Verified against syllabus & blueprint');
                            }}
                            className="btn-secondary text-xs px-2 py-1"
                          >
                            Scrutinize
                          </button>
                        )}
                        {qp.status === 'scrutiny_approved' && canUpdate && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionModal({ qp, mode: 'moderate' });
                              setRemarks('Difficulty balanced & marks distribution verified');
                            }}
                            className="btn-secondary text-xs px-2 py-1"
                          >
                            Moderate
                          </button>
                        )}
                        {qp.status === 'moderated' && canApprove && (
                          <button type="button" onClick={() => approveMut.mutate(qp._id)} className="btn-primary text-xs px-2 py-1 flex items-center gap-1">
                            <ShieldCheck size={12} /> Approve
                          </button>
                        )}
                        {qp.status === 'approved' && canApprove && (
                          <button
                            type="button"
                            onClick={() => {
                              setActionModal({ qp, mode: 'release' });
                              setRemarks('');
                              setEmergencyReplace(false);
                            }}
                            className="btn-primary text-xs px-2 py-1 flex items-center gap-1"
                          >
                            <CheckCircle2 size={12} /> Release
                          </button>
                        )}
                        {qp.fileName && (
                          <button type="button" onClick={() => handleDownload(qp)} className="btn-secondary text-xs px-2 py-1 flex items-center gap-1">
                            <Download size={12} /> Stream
                          </button>
                        )}
                        <button type="button" onClick={() => setAuditTargetId(qp._id)} className="btn-secondary text-xs px-2 py-1 flex items-center gap-1">
                          <History size={12} /> Logs ({qp.accessLogs?.length ?? 0})
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Assign Confidential Question Paper Set">
        <div className="space-y-3 text-sm">
          <div>
            <label className="label">Examination Session</label>
            <select className="input" value={form.examSessionId} onChange={(e) => setForm({ ...form, examSessionId: e.target.value })}>
              <option value="">Select session</option>
              {sessions.map((s: any) => (
                <option key={s._id} value={s._id}>{s.code} — {s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Course</label>
            <select className="input" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
              <option value="">Select course</option>
              {courses.map((c: any) => (
                <option key={c._id} value={c._id}>{c.code} — {c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Paper Title</label>
            <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Data Structures — Set A" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="label">Set Code</label>
              <input className="input" value={form.setCode} onChange={(e) => setForm({ ...form, setCode: e.target.value.toUpperCase() })} />
            </div>
            <div>
              <label className="label">Max Marks</label>
              <input type="number" className="input" value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Duration (min)</label>
              <input type="number" className="input" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label">Blueprint Schema (optional)</label>
              <select className="input" value={form.questionPaperSchemaId} onChange={(e) => setForm({ ...form, questionPaperSchemaId: e.target.value })}>
                <option value="">None</option>
                {blueprints.map((b: any) => (
                  <option key={b._id} value={b._id}>{b.name} ({b.totalMarks} marks)</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Paper Setter (Evaluator)</label>
              <select className="input" value={form.setterEvaluatorId} onChange={(e) => setForm({ ...form, setterEvaluatorId: e.target.value })}>
                <option value="">Current Staff / Custom</option>
                {evaluators.map((ev: any) => (
                  <option key={ev._id} value={ev._id}>{ev.name} ({ev.kind})</option>
                ))}
              </select>
            </div>
          </div>
          {!form.setterEvaluatorId && (
            <div>
              <label className="label">Setter Name</label>
              <input className="input" value={form.setterName} onChange={(e) => setForm({ ...form, setterName: e.target.value })} placeholder="Faculty or External Setter Name" />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={createMut.isPending} onClick={() => createMut.mutate()}>
              {createMut.isPending ? 'Creating...' : 'Create Paper Set'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(uploadTarget)} onClose={() => { setUploadTarget(null); setSelectedFile(null); }} title="Upload Confidential Question Paper Binary">
        <div className="space-y-3 text-sm">
          <p className="text-xs text-gray-500">
            Accepted formats: PDF, DOCX, or TXT (magic-byte validated, AES-256-GCM encrypted before private vault write).
          </p>
          <input
            type="file"
            accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            className="block w-full text-xs text-gray-700"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setUploadTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn-primary text-xs px-3 py-2"
              disabled={!selectedFile || uploadMut.isPending}
              onClick={() => uploadMut.mutate()}
            >
              {uploadMut.isPending ? 'Encrypting & Uploading...' : 'Upload Encrypted Paper'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(actionModal)} onClose={() => setActionModal(null)} title={actionModal?.mode === 'scrutinize' ? 'Scrutinize Question Paper' : actionModal?.mode === 'moderate' ? 'Moderate Question Paper' : 'Release Approved Question Paper'}>
        <div className="space-y-3 text-sm">
          {actionModal?.mode === 'scrutinize' && (
            <div>
              <label className="label">Scrutiny Decision</label>
              <select className="input" value={scrutinyDecision} onChange={(e) => setScrutinyDecision(e.target.value as any)}>
                <option value="approve">Approve Scrutiny</option>
                <option value="request_changes">Request Setter Revisions</option>
              </select>
            </div>
          )}
          {actionModal?.mode === 'release' && (
            <label className="flex items-center gap-2 text-xs text-gray-700">
              <input type="checkbox" checked={emergencyReplace} onChange={(e) => setEmergencyReplace(e.target.checked)} />
              Emergency Replacement (archives currently released set for this course)
            </label>
          )}
          <div>
            <label className="label">{actionModal?.mode === 'release' ? 'Emergency Reason / Release Notes' : 'Remarks (required)'}</label>
            <textarea className="input min-h-[80px]" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setActionModal(null)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={workflowMut.isPending} onClick={() => workflowMut.mutate()}>
              Confirm
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(auditTargetId)} onClose={() => setAuditTargetId(null)} title="Confidential Access & Workflow Audit Log">
        <div className="space-y-3 text-xs max-h-[60vh] overflow-y-auto">
          {auditData ? (
            <>
              <div className="font-semibold text-gray-800">
                {auditData.title} (Set {auditData.setCode} v{auditData.version})
              </div>
              <div className="space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Workflow Transitions</div>
                {(auditData.workflowHistory || []).map((wf: any, idx: number) => (
                  <div key={`wf-${idx}`} className="p-2 rounded border border-indigo-100 bg-indigo-50/40 flex justify-between">
                    <div>
                      <span className="font-semibold uppercase text-indigo-700">{wf.action}</span>{' '}
                      <span className="text-gray-600">({wf.fromStatus || 'new'} → {wf.toStatus})</span> by{' '}
                      <span className="font-medium">{wf.actorName}</span>
                      {wf.remarks && <div className="text-gray-600 mt-0.5">{wf.remarks}</div>}
                    </div>
                    <div className="text-gray-400">{wf.at ? new Date(wf.at).toLocaleString() : ''}</div>
                  </div>
                ))}
                {(auditData.workflowHistory || []).length === 0 && <div className="text-gray-400">No workflow transitions recorded yet.</div>}
              </div>
              <div className="space-y-2 pt-2 border-t border-gray-200">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Confidential Access &amp; Stream Logs</div>
                {(auditData.accessLogs || []).map((log: any, idx: number) => (
                  <div key={idx} className="p-2 rounded border border-gray-200 bg-gray-50 flex justify-between">
                    <div>
                      <span className="font-semibold uppercase text-indigo-700">{log.action}</span> by{' '}
                      <span className="font-medium">{log.actorName}</span> ({log.role || 'staff'})
                      {log.remarks && <div className="text-gray-600 mt-0.5">{log.remarks}</div>}
                    </div>
                    <div className="text-gray-400">{new Date(log.at).toLocaleString()}</div>
                  </div>
                ))}
                {(auditData.accessLogs || []).length === 0 && <div className="text-gray-400">No access logs recorded yet.</div>}
              </div>
            </>
          ) : (
            <div className="text-gray-400">Loading confidential logs...</div>
          )}
        </div>
      </Modal>
    </div>
  );
}
