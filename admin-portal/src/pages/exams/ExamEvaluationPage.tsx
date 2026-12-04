import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FileSpreadsheet,
  CheckSquare,
  Lock,
  Unlock,
  Plus,
  Upload,
  Sparkles,
  Scale,
  AlertTriangle,
} from 'lucide-react';
import {
  listExamSessions,
  listExamEvaluators,
  generateAnonymousScripts,
  listExamScripts,
  listEvaluatorAllocations,
  allocateEvaluatorBundle,
  listSessionExternalMarks,
  enterMarksBatch,
  previewMarksSpreadsheet,
  commitMarksSpreadsheet,
  verifyMarksBatch,
  moderateMarksBatch,
  lockCourseSessionMarks,
  unlockOrCorrectLockedMark,
} from '../../services/exams';
import { listCourses } from '../../services/academics';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { toast } from '../../stores/toastStore';

type TabKey = 'scripts' | 'allocations' | 'marks_entry' | 'governance';

export default function ExamEvaluationPage() {
  const qc = useQueryClient();
  const canCreateEval = usePermission('academics', 'create', 'evaluation');
  const canUpdateEval = usePermission('academics', 'update', 'evaluation');
  const canApproveExams = usePermission('academics', 'approve', 'exams');

  const [tab, setTab] = useState<TabKey>('scripts');
  const [sessionId, setSessionId] = useState('');
  const [courseId, setCourseId] = useState('');

  const [allocModal, setAllocModal] = useState(false);
  const [allocForm, setAllocForm] = useState({
    evaluatorId: '',
    bundleCode: '',
    workloadCap: 200,
    maxScripts: 50,
    overrideConflict: false,
    overrideReason: '',
  });

  // Manual marks entry state keyed by scriptId/dummyCode
  const [draftScores, setDraftScores] = useState<Record<string, { markStatus: string; marksObtained: string; remarks?: string }>>({});

  // Spreadsheet import preview
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<any | null>(null);

  // Moderation & Post-Lock Correction modals
  const [moderateOpen, setModerateOpen] = useState(false);
  const [graceDelta, setGraceDelta] = useState(2);
  const [modReason, setModReason] = useState('Moderation per exam board review');

  const [correctTarget, setCorrectTarget] = useState<any | null>(null);
  const [correctAction, setCorrectAction] = useState<'unlock' | 'correct'>('correct');
  const [correctMarks, setCorrectMarks] = useState('');
  const [correctStatus, setCorrectStatus] = useState('present');
  const [correctReason, setCorrectReason] = useState('');

  const { data: sessionsData } = useQuery({ queryKey: ['exam-sessions-eval'], queryFn: () => listExamSessions({ limit: 100 }) });
  const { data: coursesData } = useQuery({ queryKey: ['exam-courses-eval'], queryFn: () => listCourses(1, 200) });
  const { data: evaluatorsData } = useQuery({ queryKey: ['exam-evaluators-eval'], queryFn: listExamEvaluators });

  const { data: scriptsData, isLoading: scriptsLoading } = useQuery({
    queryKey: ['exam-scripts', sessionId, courseId],
    queryFn: () => listExamScripts({ examSessionId: sessionId || undefined, courseId: courseId || undefined }),
  });

  const { data: allocsData } = useQuery({
    queryKey: ['exam-allocations', sessionId, courseId],
    queryFn: () => listEvaluatorAllocations({ examSessionId: sessionId || undefined, courseId: courseId || undefined }),
  });

  const { data: marksData } = useQuery({
    queryKey: ['exam-session-marks', sessionId, courseId],
    queryFn: () => listSessionExternalMarks({ examSessionId: sessionId || undefined, courseId: courseId || undefined }),
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['exam-scripts'] });
    qc.invalidateQueries({ queryKey: ['exam-allocations'] });
    qc.invalidateQueries({ queryKey: ['exam-session-marks'] });
    qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
  };

  const genScriptsMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => generateAnonymousScripts({ examSessionId: sessionId, courseId: courseId || undefined }),
    onSuccess: (res) => {
      toast.success(`Anonymous scripts synced: ${res.createdCount} created, ${res.existingCount} existing`);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to generate anonymous scripts'),
  });

  const allocMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      allocateEvaluatorBundle({
        examSessionId: sessionId,
        courseId,
        evaluatorId: allocForm.evaluatorId,
        bundleCode: allocForm.bundleCode || undefined,
        workloadCap: Number(allocForm.workloadCap),
        maxScripts: Number(allocForm.maxScripts),
        overrideConflict: allocForm.overrideConflict,
        overrideReason: allocForm.overrideConflict ? allocForm.overrideReason : undefined,
      }),
    onSuccess: () => {
      toast.success('Evaluator bundle allocated cleanly');
      setAllocModal(false);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Allocation failed'),
  });

  const saveMarksMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: async () => {
      const targetScripts = (scriptsData?.items || []).filter((s: any) => draftScores[s._id]);
      if (targetScripts.length === 0) throw new Error('Enter at least one mark change first');
      return enterMarksBatch({
        examSessionId: sessionId,
        courseId,
        rows: targetScripts.map((s: any) => {
          const d = draftScores[s._id]!;
          return {
            scriptId: s._id,
            markStatus: d.markStatus,
            marksObtained: d.markStatus === 'present' ? Number(d.marksObtained) : 0,
            remarks: d.remarks,
          };
        }),
      });
    },
    onSuccess: (res: any) => {
      toast.success(`Saved ${res.enteredCount} mark(s) (max ${res.maxMarks})`);
      setDraftScores({});
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || e?.message || 'Failed to save marks'),
  });

  const previewImportMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => previewMarksSpreadsheet(sessionId, courseId, importFile!),
    onSuccess: (res) => {
      setImportPreview(res);
      toast.info(`Previewed ${res.totalRows} row(s): ${res.validCount} valid, ${res.errorCount} error(s)`);
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Spreadsheet preview failed'),
  });

  const commitImportMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => commitMarksSpreadsheet(sessionId, courseId, importFile!),
    onSuccess: (res) => {
      toast.success(`Imported ${res.enteredCount} mark(s) from spreadsheet`);
      setImportPreview(null);
      setImportFile(null);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Spreadsheet commit failed'),
  });

  const verifyMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => verifyMarksBatch({ examSessionId: sessionId, courseId }),
    onSuccess: (res) => {
      toast.success(`Verified ${res.verifiedCount} mark record(s) (maker-checker enforced)`);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Verification failed'),
  });

  const moderateMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => moderateMarksBatch({ examSessionId: sessionId, courseId, graceDelta: Number(graceDelta), reason: modReason }),
    onSuccess: (res) => {
      toast.success(`Moderated ${res.moderatedCount} mark(s) (raw marks preserved)`);
      setModerateOpen(false);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Moderation failed'),
  });

  const lockMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => lockCourseSessionMarks({ examSessionId: sessionId, courseId }),
    onSuccess: (res) => {
      toast.success(`Locked ${res.lockedCount} verified mark(s)`);
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Locking failed'),
  });

  const unlockCorrectMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      unlockOrCorrectLockedMark(correctTarget._id, {
        action: correctAction,
        reason: correctReason,
        marksObtained: correctAction === 'correct' && correctStatus === 'present' ? Number(correctMarks) : undefined,
        markStatus: correctAction === 'correct' ? correctStatus : undefined,
      }),
    onSuccess: () => {
      toast.success('Authorized mark unlock/correction recorded cleanly');
      setCorrectTarget(null);
      setCorrectReason('');
      refreshAll();
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Authorized correction failed'),
  });

  const downloadCsvTemplate = () => {
    const rows = [['dummyCode', 'markStatus', 'marks', 'remarks']];
    for (const sc of scriptsData?.items || []) {
      rows.push([sc.dummyCode, sc.attendanceStatus === 'absent' ? 'absent' : 'present', sc.mark?.marksObtained ?? '', '']);
    }
    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marks-template-${courseId || 'course'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sessions = sessionsData?.items || [];
  const courses = coursesData?.items || [];
  const evaluators = evaluatorsData?.items || [];
  const scripts = scriptsData?.items || [];
  const allocations = allocsData?.items || [];
  const marks = marksData?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <FileSpreadsheet size={22} className="text-primary-600" />
            Evaluation, Dummy Coding &amp; Marks Governance
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Anonymous booklet barcodes, evaluator bundles &amp; honorarium estimates, CSV/XLSX bulk import, maker-checker verification, moderation &amp; lock.
          </p>
        </div>
      </div>

      <div className="card p-4 flex flex-wrap gap-3 items-center justify-between">
        <div className="flex flex-wrap gap-3">
          <select className="input w-72" value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">All Examination Sessions</option>
            {sessions.map((s: any) => (
              <option key={s._id} value={s._id}>{s.code} — {s.name}</option>
            ))}
          </select>
          <select className="input w-64" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">All Courses</option>
            {courses.map((c: any) => (
              <option key={c._id} value={c._id}>{c.code} — {c.name}</option>
            ))}
          </select>
        </div>
        <div className="flex gap-2">
          {canCreateEval && (
            <button
              type="button"
              disabled={!sessionId || genScriptsMut.isPending}
              onClick={() => genScriptsMut.mutate()}
              className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5"
            >
              <Sparkles size={14} /> Generate Dummy Scripts
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-2 border-b border-gray-200 pb-2">
        {[
          { k: 'scripts', label: `Anonymous Scripts (${scripts.length})` },
          { k: 'allocations', label: `Evaluator Bundles (${allocations.length})` },
          { k: 'marks_entry', label: 'Marks Entry & Excel Import' },
          { k: 'governance', label: `Verify, Moderate & Lock (${marks.length})` },
        ].map((t) => (
          <button
            key={t.k}
            type="button"
            onClick={() => setTab(t.k as TabKey)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg ${
              tab === t.k ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'scripts' && (
        <div className="card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                  <th className="px-4 py-3">Dummy Code / Barcode</th>
                  <th className="px-4 py-3">Student (Unmasked)</th>
                  <th className="px-4 py-3">Booklet Serial</th>
                  <th className="px-4 py-3">Bundle / Evaluator</th>
                  <th className="px-4 py-3">Attendance</th>
                  <th className="px-4 py-3">Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {scriptsLoading ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Loading anonymous scripts...</td></tr>
                ) : scripts.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">Select a session and click Generate Dummy Scripts.</td></tr>
                ) : (
                  scripts.map((sc: any) => (
                    <tr key={sc._id} className="hover:bg-gray-50/70">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-indigo-700">
                        <div>{sc.dummyCode}</div>
                        <div className="text-[11px] text-gray-400">{sc.barcode}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium text-gray-900">{sc.studentId?.rollNumber}</div>
                        <div className="text-gray-500">{sc.studentId?.personId?.name}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {sc.bookletSeriesPrefix ? `${sc.bookletSeriesPrefix}-${sc.bookletSerialNumber}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div>{sc.bundleCode || 'Unassigned'}</div>
                        <div className="text-gray-500">{sc.assignedEvaluatorId?.name || ''}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={sc.attendanceStatus === 'present' ? 'success' : 'warning'}>{sc.attendanceStatus}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={sc.evaluationStatus === 'locked' ? 'success' : 'info'}>{sc.evaluationStatus}</Badge>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'allocations' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {canCreateEval && (
              <button
                type="button"
                disabled={!sessionId || !courseId}
                onClick={() => setAllocModal(true)}
                className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5"
              >
                <Plus size={14} /> Allocate Evaluator Bundle
              </button>
            )}
          </div>
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                  <th className="px-4 py-3">Bundle Code</th>
                  <th className="px-4 py-3">Course</th>
                  <th className="px-4 py-3">Evaluator</th>
                  <th className="px-4 py-3">Progress / Cap</th>
                  <th className="px-4 py-3">Est. Honorarium</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {allocations.map((al: any) => (
                  <tr key={al._id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-gray-900">{al.bundleCode}</td>
                    <td className="px-4 py-3 text-xs">{al.courseId?.code} — {al.courseId?.name}</td>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-medium">{al.evaluatorId?.name}</div>
                      <div className="text-gray-400">{al.evaluatorId?.kind}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">{al.completedCount} / {al.assignedCount} (cap {al.workloadCap})</td>
                    <td className="px-4 py-3 text-xs font-medium text-emerald-700">₹{al.estimatedHonorarium} (₹{al.honorariumPerScriptSnapshot}/script)</td>
                    <td className="px-4 py-3"><Badge variant={al.status === 'completed' ? 'success' : 'info'}>{al.status}</Badge></td>
                  </tr>
                ))}
                {allocations.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No evaluator bundles allocated yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'marks_entry' && (
        <div className="space-y-4">
          {!sessionId || !courseId ? (
            <div className="card p-6 text-sm text-amber-700 bg-amber-50 border-amber-200 flex items-center gap-2">
              <AlertTriangle size={16} /> Select both an Examination Session and Course above to enter marks or upload CSV/XLSX spreadsheets.
            </div>
          ) : (
            <>
              <div className="card p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-800 flex items-center gap-1.5">
                      <Upload size={15} /> Bulk Excel (.xlsx) / CSV Marks Import (Preview + Validation)
                    </h3>
                    <p className="text-xs text-gray-500">Zero scores must be recorded explicitly as 0 (`present`); blank cells are rejected or marked `not_entered`.</p>
                  </div>
                  <button type="button" onClick={downloadCsvTemplate} className="btn-secondary text-xs px-3 py-1.5">
                    Download CSV Template
                  </button>
                </div>
                <div className="flex flex-wrap gap-3 items-center">
                  <input
                    type="file"
                    disabled={!canUpdateEval}
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(e) => {
                      setImportFile(e.target.files?.[0] || null);
                      setImportPreview(null);
                    }}
                    className="text-xs"
                  />
                  {canUpdateEval && (
                    <>
                      <button
                        type="button"
                        disabled={!importFile || previewImportMut.isPending}
                        onClick={() => previewImportMut.mutate()}
                        className="btn-secondary text-xs px-3 py-1.5"
                      >
                        Preview &amp; Validate
                      </button>
                      {importPreview && importPreview.errorCount === 0 && (
                        <button
                          type="button"
                          disabled={commitImportMut.isPending}
                          onClick={() => commitImportMut.mutate()}
                          className="btn-primary text-xs px-3 py-1.5"
                        >
                          Commit {importPreview.validCount} Valid Rows
                        </button>
                      )}
                    </>
                  )}
                </div>
                {importPreview && (
                  <div className="bg-gray-50 border border-gray-200 rounded p-3 text-xs space-y-2">
                    <div className="font-semibold">
                      File: {importPreview.fileName} · Max {importPreview.maxMarks} · Valid: {importPreview.validCount} · Errors: {importPreview.errorCount}
                    </div>
                    {importPreview.errors?.length > 0 && (
                      <div className="text-red-700 space-y-1">
                        {importPreview.errors.slice(0, 10).map((err: any, i: number) => (
                          <div key={i}>Row {err.rowNumber} ({err.key}): {err.error}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="card overflow-hidden">
                <div className="p-3 bg-gray-50 border-b border-gray-200 flex justify-between items-center">
                  <span className="text-xs font-semibold text-gray-700">Direct Script Marks Entry</span>
                  {canUpdateEval && (
                    <button
                      type="button"
                      disabled={saveMarksMut.isPending}
                      onClick={() => saveMarksMut.mutate()}
                      className="btn-primary text-xs px-3 py-1.5"
                    >
                      Save Changed Marks
                    </button>
                  )}
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                      <th className="px-4 py-2">Dummy Code</th>
                      <th className="px-4 py-2">Mark Status</th>
                      <th className="px-4 py-2">Marks Obtained</th>
                      <th className="px-4 py-2">Current State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {scripts.map((sc: any) => {
                      const draft = draftScores[sc._id] ?? {
                        markStatus: sc.mark?.markStatus || (sc.attendanceStatus === 'absent' ? 'absent' : 'present'),
                        marksObtained: sc.mark ? String(sc.mark.marksObtained) : '',
                      };
                      const isLocked = Boolean(sc.mark?.locked);
                      return (
                        <tr key={sc._id}>
                          <td className="px-4 py-2 font-mono text-xs">{sc.dummyCode}</td>
                          <td className="px-4 py-2">
                            <select
                              disabled={isLocked}
                              className="input py-1 text-xs w-40"
                              value={draft.markStatus}
                              onChange={(e) => setDraftScores({ ...draftScores, [sc._id]: { ...draft, markStatus: e.target.value } })}
                            >
                              <option value="present">present</option>
                              <option value="absent">absent</option>
                              <option value="withheld">withheld</option>
                              <option value="malpractice">malpractice</option>
                              <option value="not_entered">not_entered</option>
                            </select>
                          </td>
                          <td className="px-4 py-2">
                            <input
                              type="number"
                              disabled={isLocked || draft.markStatus !== 'present'}
                              className="input py-1 text-xs w-28"
                              value={draft.markStatus === 'present' ? draft.marksObtained : '0'}
                              onChange={(e) => setDraftScores({ ...draftScores, [sc._id]: { ...draft, marksObtained: e.target.value } })}
                            />
                          </td>
                          <td className="px-4 py-2 text-xs">
                            {isLocked ? <Badge variant="success">Locked</Badge> : sc.mark ? <Badge variant="info">{sc.mark.verificationStatus}</Badge> : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'governance' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 justify-end">
            {canUpdateEval && (
              <>
                <button type="button" disabled={!sessionId || !courseId || verifyMut.isPending} onClick={() => verifyMut.mutate()} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5">
                  <CheckSquare size={14} /> Verify (Maker-Checker)
                </button>
                <button type="button" disabled={!sessionId || !courseId} onClick={() => setModerateOpen(true)} className="btn-secondary text-xs px-3 py-2 flex items-center gap-1.5">
                  <Scale size={14} /> Moderate / Grace
                </button>
                <button type="button" disabled={!sessionId || !courseId || lockMut.isPending} onClick={() => lockMut.mutate()} className="btn-primary text-xs px-3 py-2 flex items-center gap-1.5">
                  <Lock size={14} /> Lock Verified Marks
                </button>
              </>
            )}
          </div>
          <div className="card overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left text-xs font-semibold text-gray-500 uppercase">
                  <th className="px-4 py-3">Student / Script</th>
                  <th className="px-4 py-3">Course</th>
                  <th className="px-4 py-3">Raw → Final</th>
                  <th className="px-4 py-3">Mark Status</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3 text-right">Authorized Override</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {marks.map((m: any) => (
                  <tr key={m._id}>
                    <td className="px-4 py-3 text-xs">
                      <div className="font-medium text-gray-900">{m.studentId?.rollNumber}</div>
                      <div className="font-mono text-[11px] text-gray-500">{m.dummyCode || 'Manual'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">{m.courseId?.code}</td>
                    <td className="px-4 py-3 text-xs">
                      {m.rawMarks !== undefined && m.rawMarks !== m.marksObtained ? (
                        <span>{m.rawMarks} → <strong className="text-indigo-700">{m.marksObtained}</strong> (+{m.graceMarks}) / {m.maxMarks}</span>
                      ) : (
                        <span><strong>{m.marksObtained}</strong> / {m.maxMarks}</span>
                      )}
                    </td>
                    <td className="px-4 py-3"><Badge variant={m.markStatus === 'present' ? 'info' : 'warning'}>{m.markStatus || 'present'} ({m.result})</Badge></td>
                    <td className="px-4 py-3"><Badge variant={m.locked ? 'success' : 'default'}>{m.locked ? 'locked' : m.verificationStatus}</Badge></td>
                    <td className="px-4 py-3 text-right">
                      {canApproveExams && (
                        <button
                          type="button"
                          onClick={() => {
                            setCorrectTarget(m);
                            setCorrectAction('correct');
                            setCorrectStatus(m.markStatus || 'present');
                            setCorrectMarks(String(m.marksObtained));
                            setCorrectReason('');
                          }}
                          className="btn-secondary text-xs px-2 py-1 inline-flex items-center gap-1"
                        >
                          <Unlock size={12} /> Unlock / Correct
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {marks.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No external mark rows entered for this selection.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={allocModal} onClose={() => setAllocModal(false)} title="Allocate Evaluator Bundle">
        <div className="space-y-3 text-sm">
          <div>
            <label className="label">Approved Evaluator</label>
            <select className="input" value={allocForm.evaluatorId} onChange={(e) => setAllocForm({ ...allocForm, evaluatorId: e.target.value })}>
              <option value="">Select evaluator</option>
              {evaluators.map((ev: any) => (
                <option key={ev._id} value={ev._id}>{ev.name} ({ev.kind} · ₹{ev.honorariumPerScript || 0}/script)</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="label">Bundle Code (auto if empty)</label>
              <input className="input" value={allocForm.bundleCode} onChange={(e) => setAllocForm({ ...allocForm, bundleCode: e.target.value })} />
            </div>
            <div>
              <label className="label">Scripts in Bundle</label>
              <input type="number" className="input" value={allocForm.maxScripts} onChange={(e) => setAllocForm({ ...allocForm, maxScripts: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label">Session Cap</label>
              <input type="number" className="input" value={allocForm.workloadCap} onChange={(e) => setAllocForm({ ...allocForm, workloadCap: Number(e.target.value) })} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-gray-700">
            <input type="checkbox" checked={allocForm.overrideConflict} onChange={(e) => setAllocForm({ ...allocForm, overrideConflict: e.target.checked })} />
            Override instructor/setter conflict check with documented reason
          </label>
          {allocForm.overrideConflict && (
            <input className="input text-xs" placeholder="Override justification..." value={allocForm.overrideReason} onChange={(e) => setAllocForm({ ...allocForm, overrideReason: e.target.value })} />
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setAllocModal(false)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={!allocForm.evaluatorId || allocMut.isPending} onClick={() => allocMut.mutate()}>
              Allocate Bundle
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={moderateOpen} onClose={() => setModerateOpen(false)} title="Apply Grace / Moderation (Preserves Raw Marks)">
        <div className="space-y-3 text-sm">
          <div>
            <label className="label">Grace / Scaling Delta (+/-)</label>
            <input type="number" className="input" value={graceDelta} onChange={(e) => setGraceDelta(Number(e.target.value))} />
          </div>
          <div>
            <label className="label">Board Moderation Reason</label>
            <textarea className="input min-h-[70px]" value={modReason} onChange={(e) => setModReason(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setModerateOpen(false)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={moderateMut.isPending} onClick={() => moderateMut.mutate()}>
              Apply Moderation
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(correctTarget)} onClose={() => setCorrectTarget(null)} title="Authorized Post-Lock Unlock / Correction">
        <div className="space-y-3 text-sm">
          <div>
            <label className="label">Action</label>
            <select className="input" value={correctAction} onChange={(e) => setCorrectAction(e.target.value as any)}>
              <option value="correct">Correct Marks &amp; Re-Submit for Verification</option>
              <option value="unlock">Unlock Only (Reopen to Submitted)</option>
            </select>
          </div>
          {correctAction === 'correct' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Mark Status</label>
                <select className="input" value={correctStatus} onChange={(e) => setCorrectStatus(e.target.value)}>
                  <option value="present">present</option>
                  <option value="absent">absent</option>
                  <option value="withheld">withheld</option>
                  <option value="malpractice">malpractice</option>
                </select>
              </div>
              <div>
                <label className="label">Marks Obtained</label>
                <input type="number" disabled={correctStatus !== 'present'} className="input" value={correctMarks} onChange={(e) => setCorrectMarks(e.target.value)} />
              </div>
            </div>
          )}
          <div>
            <label className="label">Mandatory Audit Justification (&ge; 5 chars)</label>
            <textarea className="input min-h-[70px]" value={correctReason} onChange={(e) => setCorrectReason(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs px-3 py-2" onClick={() => setCorrectTarget(null)}>Cancel</button>
            <button type="button" className="btn-primary text-xs px-3 py-2" disabled={correctReason.trim().length < 5 || unlockCorrectMut.isPending} onClick={() => unlockCorrectMut.mutate()}>
              Confirm
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
