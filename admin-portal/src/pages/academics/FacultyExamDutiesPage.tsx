import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, CalendarClock, MapPin, ClipboardCheck, CheckCircle2, FileLock2, FileSpreadsheet, Upload, Send, Download } from 'lucide-react';
import {
  listMyFacultyDuties,
  getScheduleAttendanceRoster,
  saveExamAttendanceDraft,
  finalizeExamAttendance,
  listMyQuestionPapers,
  uploadQuestionPaperFile,
  submitQuestionPaper,
  downloadQuestionPaperFile,
  listMyEvaluatorAllocations,
  listMyMaskedScripts,
  enterMarksBatch,
} from '../../services/exams';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

const ATT_STATUSES = ['present', 'absent', 'malpractice', 'withheld', 'excused'] as const;

export default function FacultyExamDutiesPage() {
  const qc = useQueryClient();
  const [activeScheduleId, setActiveScheduleId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [maskedDrafts, setMaskedDrafts] = useState<Record<string, { markStatus: string; marksObtained: string }>>({});
  const [qpFiles, setQpFiles] = useState<Record<string, File | null>>({});

  const { data: myQpData } = useQuery({
    queryKey: ['my-assigned-qps'],
    queryFn: listMyQuestionPapers,
  });

  const { data: myAllocData } = useQuery({
    queryKey: ['my-eval-allocations'],
    queryFn: listMyEvaluatorAllocations,
  });

  const { data: myScriptsData } = useQuery({
    queryKey: ['my-masked-scripts'],
    queryFn: () => listMyMaskedScripts(),
  });

  const qpUploadMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, file }: { id: string; file: File }) => uploadQuestionPaperFile(id, file),
    onSuccess: () => {
      toast.success('Question paper uploaded to encrypted vault');
      qc.invalidateQueries({ queryKey: ['my-assigned-qps'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Upload failed'),
  });

  const qpSubmitMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => submitQuestionPaper(id, 'Submitted by assigned setter'),
    onSuccess: () => {
      toast.success('Question paper submitted for scrutiny');
      qc.invalidateQueries({ queryKey: ['my-assigned-qps'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Submit failed'),
  });

  const saveMaskedMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: async () => {
      const target = (myScriptsData?.items || []).filter((s: any) => maskedDrafts[s._id]);
      if (target.length === 0) throw new Error('Enter at least one script mark');
      const byPair = new Map<string, any[]>();
      for (const s of target) {
        const key = `${s.examSession?._id}:${s.course?._id}`;
        const list = byPair.get(key) || [];
        list.push(s);
        byPair.set(key, list);
      }
      for (const [key, list] of byPair.entries()) {
        const [examSessionId, courseId] = key.split(':');
        await enterMarksBatch({
          examSessionId,
          courseId,
          rows: list.map((s) => {
            const d = maskedDrafts[s._id]!;
            return {
              scriptId: s._id,
              markStatus: d.markStatus,
              marksObtained: d.markStatus === 'present' ? Number(d.marksObtained) : 0,
            };
          }),
        });
      }
    },
    onSuccess: () => {
      toast.success('Assigned script marks submitted cleanly');
      setMaskedDrafts({});
      qc.invalidateQueries({ queryKey: ['my-masked-scripts'] });
      qc.invalidateQueries({ queryKey: ['my-eval-allocations'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || e?.message || 'Failed to save marks'),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['my-faculty-exam-duties'],
    queryFn: listMyFacultyDuties,
  });

  const { data: rosterData, isLoading: rosterLoading } = useQuery({
    queryKey: ['faculty-exam-attendance-roster', activeScheduleId],
    enabled: Boolean(activeScheduleId),
    queryFn: async () => {
      const res = await getScheduleAttendanceRoster(activeScheduleId!);
      const initial: Record<string, string> = {};
      for (const row of res.roster || []) {
        initial[row.studentId] = row.status || 'present';
      }
      setStatuses(initial);
      return res;
    },
  });

  const saveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      saveExamAttendanceDraft({
        examScheduleId: activeScheduleId!,
        entries: (rosterData?.roster || []).map((r: any) => ({
          studentId: r.studentId,
          status: (statuses[r.studentId] || 'present') as any,
        })),
      }),
    onSuccess: () => {
      toast.success('Attendance sheet saved');
      qc.invalidateQueries({ queryKey: ['faculty-exam-attendance-roster', activeScheduleId] });
      qc.invalidateQueries({ queryKey: ['my-faculty-exam-duties'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to save attendance'),
  });

  const finalizeMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => finalizeExamAttendance({ examScheduleId: activeScheduleId! }),
    onSuccess: () => {
      toast.success('Exam attendance sheet finalized & locked');
      qc.invalidateQueries({ queryKey: ['faculty-exam-attendance-roster', activeScheduleId] });
      qc.invalidateQueries({ queryKey: ['my-faculty-exam-duties'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to finalize attendance'),
  });

  const duties = data?.items || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <ShieldCheck size={22} className="text-primary-600" />
            My Examination Duties
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Assigned invigilation schedule and room attendance marking for your examination halls.
          </p>
        </div>
        {data?.faculty && (
          <div className="text-xs bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-sm">
            <span className="font-semibold text-gray-700">{data.faculty.employeeCode}</span> ·{' '}
            <span className="text-gray-500">{data.faculty.designation}</span>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">
          Loading assigned invigilation duties...
        </div>
      ) : duties.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center">
          <p className="text-sm font-medium text-gray-700">No published examination duties assigned to you yet.</p>
          <p className="text-xs text-gray-500 mt-1">Only published invigilation duties for active schedules appear here.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {duties.map((d: any) => (
            <div key={`${d.rosterId}-${d.roomName}`} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-col justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-navy text-sm">
                    {d.course?.code} — {d.course?.name}
                  </span>
                  <Badge variant={d.attendanceFinalized ? 'success' : 'info'}>
                    {d.attendanceFinalized ? 'Attendance Finalized' : d.role.replace('_', ' ')}
                  </Badge>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-gray-600">
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock size={13} />
                    {new Date(d.date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} ({d.startTime}–{d.endTime})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={13} />
                    {d.roomName}
                  </span>
                </div>
                <p className="text-[11px] text-gray-500">
                  Session: {d.examSession?.code} ({d.examSession?.name}) · Marked: {d.attendanceMarkedCount}
                </p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveScheduleId(d.examScheduleId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
                >
                  <ClipboardCheck size={14} />
                  {d.attendanceFinalized ? 'View Attendance Sheet' : 'Mark Hall Attendance'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(activeScheduleId)}
        onClose={() => setActiveScheduleId(null)}
        title="Exam Hall Attendance Roster"
        widthClass="max-w-2xl"
      >
        {rosterLoading ? (
          <div className="py-8 text-center text-sm text-gray-500">Loading assigned room candidates...</div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-xs text-gray-600">
              <span>
                {rosterData?.schedule?.courseId?.code} — {rosterData?.schedule?.courseId?.name}
              </span>
              <Badge variant={rosterData?.finalized ? 'success' : 'warning'}>
                {rosterData?.finalized ? `Finalized by ${rosterData.finalizedByName || 'Invigilator'}` : 'Draft'}
              </Badge>
            </div>
            <div className="max-h-80 overflow-y-auto border border-gray-200 rounded-lg divide-y">
              {(rosterData?.roster || []).map((row: any) => (
                <div key={row.studentId} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div>
                    <div className="font-medium text-gray-800">{row.rollNumber} · {row.studentName}</div>
                    <div className="text-[11px] text-gray-500">{row.roomName || 'Assigned Room'} {row.seatNumber ? `· Seat ${row.seatNumber}` : ''}</div>
                  </div>
                  <select
                    disabled={rosterData?.finalized}
                    value={statuses[row.studentId] || 'present'}
                    onChange={(e) => setStatuses((prev) => ({ ...prev, [row.studentId]: e.target.value }))}
                    className="border border-gray-300 rounded-md px-2 py-1 text-xs"
                  >
                    {ATT_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            {!rosterData?.finalized && (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={saveMut.isPending}
                  onClick={() => saveMut.mutate()}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  {saveMut.isPending ? 'Saving...' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  disabled={finalizeMut.isPending}
                  onClick={async () => {
                    const { confirmed } = await confirmAction({
                      title: 'Finalize Attendance Sheet',
                      message: 'Once finalized, further changes require Examination Branch approver override with reason.',
                      confirmLabel: 'Finalize & Lock',
                    });
                    if (confirmed) finalizeMut.mutate();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                >
                  <CheckCircle2 size={14} />
                  {finalizeMut.isPending ? 'Finalizing...' : 'Finalize & Lock'}
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Scoped Assigned Question Papers */}
      <div className="card p-5 space-y-3">
        <h3 className="text-base font-semibold text-navy flex items-center gap-2">
          <FileLock2 size={18} className="text-indigo-600" />
          Assigned Confidential Question Papers ({(myQpData?.items || []).length})
        </h3>
        {(myQpData?.items || []).length === 0 ? (
          <p className="text-xs text-gray-500">No question paper setting or scrutiny assignments currently assigned to you.</p>
        ) : (
          <div className="space-y-2">
            {(myQpData?.items || []).map((qp: any) => (
              <div key={qp._id} className="p-3 rounded-lg border border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-gray-900">{qp.title} (Set {qp.setCode} v{qp.version})</div>
                  <div className="text-gray-500">{qp.courseId?.code} · {qp.examSessionId?.code} · Status: <strong>{qp.status}</strong></div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {['draft', 'scrutiny_requested'].includes(qp.status) && (
                    <>
                      <input type="file" accept=".pdf,.docx,.txt" onChange={(e) => setQpFiles({ ...qpFiles, [qp._id]: e.target.files?.[0] || null })} className="text-xs max-w-[180px]" />
                      <button
                        type="button"
                        disabled={!qpFiles[qp._id] || qpUploadMut.isPending}
                        onClick={() => qpUploadMut.mutate({ id: qp._id, file: qpFiles[qp._id]! })}
                        className="btn-secondary text-xs px-2.5 py-1 inline-flex items-center gap-1"
                      >
                        <Upload size={12} /> Upload
                      </button>
                      {qp.fileName && (
                        <button type="button" onClick={() => qpSubmitMut.mutate(qp._id)} className="btn-primary text-xs px-2.5 py-1 inline-flex items-center gap-1">
                          <Send size={12} /> Submit
                        </button>
                      )}
                    </>
                  )}
                  {qp.fileName && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const blob = await downloadQuestionPaperFile(qp._id);
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = qp.fileName || `QP-${qp.setCode}.pdf`;
                          a.click();
                          URL.revokeObjectURL(url);
                        } catch (err: any) {
                          toast.error(err?.response?.data?.error || 'Unable to download confidential paper');
                        }
                      }}
                      className="btn-secondary text-xs px-2.5 py-1 inline-flex items-center gap-1"
                    >
                      <Download size={12} /> Download
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Scoped Masked Evaluator Scripts */}
      <div className="card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-navy flex items-center gap-2">
            <FileSpreadsheet size={18} className="text-emerald-600" />
            Assigned Evaluation Bundles &amp; Anonymous Scripts ({(myScriptsData?.items || []).length})
          </h3>
          {(myScriptsData?.items || []).length > 0 && (
            <button type="button" disabled={saveMaskedMut.isPending} onClick={() => saveMaskedMut.mutate()} className="btn-primary text-xs px-3 py-1.5">
              Save Assigned Script Marks
            </button>
          )}
        </div>
        {(myAllocData?.items || []).length > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            {(myAllocData?.items || []).map((al: any) => (
              <div key={al._id} className="px-2.5 py-1.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800">
                Bundle <strong>{al.bundleCode}</strong> · {al.courseId?.code} · {al.completedCount}/{al.assignedCount} graded
              </div>
            ))}
          </div>
        )}
        {(myScriptsData?.items || []).length === 0 ? (
          <p className="text-xs text-gray-500">No anonymous script evaluation bundles currently assigned to you.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200 text-left font-semibold text-gray-500 uppercase">
                  <th className="px-3 py-2">Dummy Code (Identity Masked)</th>
                  <th className="px-3 py-2">Course / Bundle</th>
                  <th className="px-3 py-2">Mark Status</th>
                  <th className="px-3 py-2">Marks (Max)</th>
                  <th className="px-3 py-2">Stage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {(myScriptsData?.items || []).map((sc: any) => {
                  const d = maskedDrafts[sc._id] ?? {
                    markStatus: sc.mark?.markStatus || (sc.attendanceStatus === 'absent' ? 'absent' : 'present'),
                    marksObtained: sc.mark ? String(sc.mark.marksObtained) : '',
                  };
                  const locked = Boolean(sc.mark?.locked || ['verified', 'moderated', 'locked'].includes(sc.mark?.verificationStatus));
                  return (
                    <tr key={sc._id}>
                      <td className="px-3 py-2 font-mono font-semibold text-indigo-700">{sc.dummyCode}</td>
                      <td className="px-3 py-2">{sc.course?.code} · {sc.bundleCode}</td>
                      <td className="px-3 py-2">
                        <select
                          disabled={locked}
                          className="input py-1 text-xs w-32"
                          value={d.markStatus}
                          onChange={(e) => setMaskedDrafts({ ...maskedDrafts, [sc._id]: { ...d, markStatus: e.target.value } })}
                        >
                          <option value="present">present</option>
                          <option value="absent">absent</option>
                          <option value="withheld">withheld</option>
                          <option value="malpractice">malpractice</option>
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            disabled={locked || d.markStatus !== 'present'}
                            className="input py-1 text-xs w-20"
                            value={d.markStatus === 'present' ? d.marksObtained : '0'}
                            onChange={(e) => setMaskedDrafts({ ...maskedDrafts, [sc._id]: { ...d, marksObtained: e.target.value } })}
                          />
                          <span className="text-gray-400">/ {sc.maxMarks}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={locked ? 'success' : 'info'}>{sc.mark?.verificationStatus || sc.evaluationStatus}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
