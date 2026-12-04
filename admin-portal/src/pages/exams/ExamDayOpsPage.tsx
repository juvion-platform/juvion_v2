import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, ShieldAlert, BookOpenCheck, Accessibility, Plus, CheckCircle2, Edit3 } from 'lucide-react';
import {
  listExamSessions,
  listSessionTimetables,
  listSessionRegistrations,
  getScheduleAttendanceRoster,
  saveExamAttendanceDraft,
  finalizeExamAttendance,
  correctExamAttendance,
  listExamIncidents,
  reportExamIncident,
  reviewExamIncident,
  listExamBooklets,
  issueBookletBundle,
  recordBookletUsage,
  reconcileBookletBundle,
  listExamAccommodations,
  upsertExamAccommodation,
  decideExamAccommodation,
} from '../../services/exams';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

const ATT_STATUSES = ['present', 'absent', 'malpractice', 'withheld', 'excused'] as const;

export default function ExamDayOpsPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [tab, setTab] = useState<'attendance' | 'incidents' | 'booklets' | 'accommodations'>('attendance');
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [attDraft, setAttDraft] = useState<Record<string, string>>({});

  // Correction modal
  const [corrModal, setCorrModal] = useState<{ open: boolean; studentId: string; roll: string; toStatus: string; reason: string }>({
    open: false,
    studentId: '',
    roll: '',
    toStatus: 'present',
    reason: '',
  });

  // Incident modals
  const [incModal, setIncModal] = useState(false);
  const [incForm, setIncForm] = useState({ studentId: '', severity: 'medium', category: 'copying', roomName: '', description: '', seizedItems: '' });
  const [revIncModal, setRevIncModal] = useState<{ open: boolean; id: string; status: 'under_review' | 'resolved' | 'dismissed'; committeeDecision: string; actionRecommended: 'none' | 'warning' | 'refer_to_committee' }>({
    open: false,
    id: '',
    status: 'resolved',
    committeeDecision: '',
    actionRecommended: 'warning',
  });

  // Booklet modals
  const [bkModal, setBkModal] = useState(false);
  const [bkForm, setBkForm] = useState({ roomName: 'Main Exam Hall', seriesPrefix: 'BK26', serialStart: 1001, serialEnd: 1030 });
  const [bkUsageModal, setBkUsageModal] = useState<{ open: boolean; id: string; rangeLabel: string; serialNumbersText: string; status: 'issued' | 'returned' | 'damaged' | 'missing'; studentId: string; remarks: string }>({
    open: false, id: '', rangeLabel: '', serialNumbersText: '', status: 'issued', studentId: '', remarks: '',
  });
  const [bkReconcileModal, setBkReconcileModal] = useState<{ open: boolean; id: string; rangeLabel: string; notes: string }>({
    open: false, id: '', rangeLabel: '', notes: 'All physical booklets counted and matched',
  });

  // Accommodation modal
  const [accModal, setAccModal] = useState(false);
  const [accForm, setAccForm] = useState({ studentId: '', arrangementType: 'extra_time_minutes', extraMinutes: 30, scribeName: '', operationalInstructions: '' });

  const { data: sessData } = useQuery({ queryKey: ['exam-sessions-ops'], queryFn: () => listExamSessions({ limit: 50 }) });
  const sessions = sessData?.items || [];
  const activeSessionId = selectedSessionId || sessions[0]?._id || '';

  const { data: ttData } = useQuery({
    queryKey: ['exam-timetables-ops', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionTimetables({ examSessionId: activeSessionId }),
  });
  const schedules = (ttData?.items || []).filter((s: any) => ['approved', 'scheduled', 'conducted'].includes(s.status));
  const activeScheduleId = selectedScheduleId || schedules[0]?._id || '';

  const { data: regsData } = useQuery({
    queryKey: ['exam-regs-ops-dd', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionRegistrations({ examSessionId: activeSessionId, limit: 100 }),
  });
  const uniqueStudents = Array.from(
    new Map((regsData?.items || []).map((r: any) => [String(r.studentId?._id || r.studentId), r.studentId])).values(),
  );

  const { data: rosterData, isLoading: attLoading, isError: attError } = useQuery({
    queryKey: ['exam-attendance-roster', activeScheduleId],
    enabled: Boolean(activeScheduleId) && tab === 'attendance',
    queryFn: async () => {
      const res = await getScheduleAttendanceRoster(activeScheduleId);
      const map: Record<string, string> = {};
      for (const r of res.roster || []) map[r.studentId] = r.status || 'present';
      setAttDraft(map);
      return res;
    },
  });

  const { data: incData, isLoading: incLoading, isError: incError } = useQuery({
    queryKey: ['exam-incidents', activeSessionId],
    enabled: Boolean(activeSessionId) && tab === 'incidents',
    queryFn: () => listExamIncidents({ examSessionId: activeSessionId }),
  });

  const { data: bkData, isLoading: bkLoading, isError: bkError } = useQuery({
    queryKey: ['exam-booklets', activeSessionId],
    enabled: Boolean(activeSessionId) && tab === 'booklets',
    queryFn: () => listExamBooklets({ examSessionId: activeSessionId }),
  });

  const { data: accData, isLoading: accLoading, isError: accError } = useQuery({
    queryKey: ['exam-accommodations', activeSessionId],
    enabled: Boolean(activeSessionId) && tab === 'accommodations',
    queryFn: () => listExamAccommodations({ examSessionId: activeSessionId }),
  });

  const saveAttMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      saveExamAttendanceDraft({
        examScheduleId: activeScheduleId,
        entries: (rosterData?.roster || []).map((r: any) => ({
          studentId: r.studentId,
          status: (attDraft[r.studentId] || 'present') as any,
        })),
      }),
    onSuccess: () => {
      toast.success('Attendance draft saved');
      qc.invalidateQueries({ queryKey: ['exam-attendance-roster', activeScheduleId] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to save attendance'),
  });

  const finalizeAttMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => finalizeExamAttendance({ examScheduleId: activeScheduleId }),
    onSuccess: () => {
      toast.success('Attendance finalized & locked');
      qc.invalidateQueries({ queryKey: ['exam-attendance-roster', activeScheduleId] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to finalize attendance'),
  });

  const corrAttMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => correctExamAttendance(activeScheduleId, { studentId: corrModal.studentId, toStatus: corrModal.toStatus, reason: corrModal.reason }),
    onSuccess: () => {
      toast.success('Post-finalization correction recorded cleanly');
      setCorrModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-attendance-roster', activeScheduleId] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to apply correction'),
  });

  const reportIncMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => reportExamIncident({ examSessionId: activeSessionId, examScheduleId: activeScheduleId, ...incForm }),
    onSuccess: () => {
      toast.success('Confidential incident report logged');
      setIncModal(false);
      qc.invalidateQueries({ queryKey: ['exam-incidents'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to log incident'),
  });

  const reviewIncMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      reviewExamIncident(revIncModal.id, {
        status: revIncModal.status,
        committeeDecision: revIncModal.committeeDecision,
        actionRecommended: revIncModal.actionRecommended,
      }),
    onSuccess: () => {
      toast.success('Incident review recorded (no automatic grade mutation)');
      setRevIncModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-incidents'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to update incident'),
  });

  const issueBkMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      issueBookletBundle({
        examSessionId: activeSessionId,
        examScheduleId: activeScheduleId,
        roomName: bkForm.roomName,
        seriesPrefix: bkForm.seriesPrefix,
        serialStart: Number(bkForm.serialStart),
        serialEnd: Number(bkForm.serialEnd),
      }),
    onSuccess: () => {
      toast.success('Serial booklet bundle issued cleanly');
      setBkModal(false);
      qc.invalidateQueries({ queryKey: ['exam-booklets'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to issue booklet bundle'),
  });

  const recordUsageBkMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => {
      const nums = Array.from(
        new Set(
          bkUsageModal.serialNumbersText
            .split(',')
            .flatMap((part) => {
              const t = part.trim();
              if (!t) return [];
              const m = t.match(/^(\d+)\s*-\s*(\d+)$/);
              if (m) {
                const start = Number(m[1]);
                const end = Number(m[2]);
                if (end < start || end - start > 500) return [];
                return Array.from({ length: end - start + 1 }, (_, i) => start + i);
              }
              const n = Number(t);
              return Number.isInteger(n) && n >= 1 ? [n] : [];
            }),
        ),
      );
      return recordBookletUsage(bkUsageModal.id, {
        serialNumbers: nums,
        status: bkUsageModal.status,
        ...(bkUsageModal.studentId ? { studentId: bkUsageModal.studentId } : {}),
        ...(bkUsageModal.remarks ? { remarks: bkUsageModal.remarks } : {}),
      });
    },
    onSuccess: () => {
      toast.success('Booklet serial usage recorded');
      setBkUsageModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-booklets'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to update booklet usage'),
  });

  const reconcileBkMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => reconcileBookletBundle(bkReconcileModal.id, bkReconcileModal.notes.trim() || undefined),
    onSuccess: () => {
      toast.success('Booklet bundle reconciled');
      setBkReconcileModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-booklets'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to reconcile booklet bundle'),
  });

  const saveAccMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      upsertExamAccommodation({
        examSessionId: activeSessionId,
        studentId: accForm.studentId,
        arrangementType: accForm.arrangementType,
        extraMinutes: accForm.arrangementType === 'extra_time_minutes' ? Number(accForm.extraMinutes) : undefined,
        scribeName: accForm.arrangementType === 'scribe' ? accForm.scribeName : undefined,
        operationalInstructions: accForm.operationalInstructions,
      }),
    onSuccess: () => {
      toast.success('Operational accommodation saved');
      setAccModal(false);
      qc.invalidateQueries({ queryKey: ['exam-accommodations'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to save accommodation'),
  });

  const decideAccMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, decision }: { id: string; decision: 'approved' | 'rejected' }) =>
      decideExamAccommodation(id, { decision, reason: `${decision} from operations console` }),
    onSuccess: () => {
      toast.success('Accommodation decision recorded');
      qc.invalidateQueries({ queryKey: ['exam-accommodations'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to update accommodation'),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy flex items-center gap-2">
            <ClipboardCheck size={22} className="text-primary-600" />
            Exam-Day Operations
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Track attendance sheets with post-finalization audit, confidential malpractice review, serial answer booklets, and operational accommodations.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { k: 'attendance', label: 'Attendance Roster', icon: ClipboardCheck },
            { k: 'incidents', label: 'Confidential Incidents', icon: ShieldAlert },
            { k: 'booklets', label: 'Answer Booklets', icon: BookOpenCheck },
            { k: 'accommodations', label: 'Accommodations', icon: Accessibility },
          ].map((tItem) => {
            const Icon = tItem.icon;
            return (
              <button
                key={tItem.k}
                type="button"
                onClick={() => setTab(tItem.k as any)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${tab === tItem.k ? 'bg-navy text-white' : 'bg-white border border-gray-200 text-gray-700'}`}
              >
                <Icon size={14} /> {tItem.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Shared Session / Schedule Selector */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
          <label className="block text-xs font-medium text-gray-600 mb-1">Examination Session</label>
          <select
            value={activeSessionId}
            onChange={(e) => {
              setSelectedSessionId(e.target.value);
              setSelectedScheduleId('');
            }}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            {sessions.map((s: any) => <option key={s._id} value={s._id}>{s.code} — {s.name}</option>)}
          </select>
        </div>
        {tab !== 'accommodations' && (
          <div className="min-w-[220px] flex-1">
            <label className="block text-xs font-medium text-gray-600 mb-1">Scheduled Paper</label>
            <select
              value={activeScheduleId}
              onChange={(e) => setSelectedScheduleId(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            >
              {schedules.length === 0 ? <option value="">No scheduled papers</option> : null}
              {schedules.map((s: any) => (
                <option key={s._id} value={s._id}>
                  {s.courseId?.code || 'COURSE'} — {new Date(s.date).toISOString().slice(0, 10)} ({s.startTime})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {(attLoading || incLoading || bkLoading || accLoading) && (
        <p className="text-xs text-primary-600 font-medium">Loading live examination records...</p>
      )}
      {(attError || incError || bkError || accError) && (
        <p className="text-xs text-red-600 font-medium">Failed to load one or more operational tabs.</p>
      )}

      {tab === 'attendance' && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant={rosterData?.finalized ? 'success' : 'warning'}>
                {rosterData?.finalized ? `Finalized (${rosterData.finalizedByName || ''})` : 'Editable Draft'}
              </Badge>
              <span className="text-xs text-gray-500">{rosterData?.roster?.length || 0} candidate(s)</span>
            </div>
            {!rosterData?.finalized && canUpdate && activeScheduleId && (rosterData?.roster?.length || 0) > 0 && (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saveAttMut.isPending}
                  onClick={() => saveAttMut.mutate()}
                  className="px-3 py-1.5 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Save Draft
                </button>
                <button
                  type="button"
                  disabled={finalizeAttMut.isPending}
                  onClick={async () => {
                    const { confirmed } = await confirmAction({
                      title: 'Finalize Attendance Sheet',
                      message: 'Lock this attendance sheet? Post-finalization edits require Principal approval with an audit reason.',
                      confirmLabel: 'Finalize Attendance',
                    });
                    if (confirmed) finalizeAttMut.mutate();
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                >
                  <CheckCircle2 size={14} /> Finalize & Lock
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="px-3 py-2">Roll #</th>
                  <th className="px-3 py-2">Candidate</th>
                  <th className="px-3 py-2">Room / Seat</th>
                  <th className="px-3 py-2">Status</th>
                  {rosterData?.finalized && canApprove && <th className="px-3 py-2 text-right">Correction</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {(rosterData?.roster || []).map((row: any) => (
                  <tr key={row.studentId}>
                    <td className="px-3 py-2 font-mono">{row.rollNumber}</td>
                    <td className="px-3 py-2 font-medium text-gray-800">{row.studentName}</td>
                    <td className="px-3 py-2 text-gray-500">{row.roomName || 'TBD'} {row.seatNumber ? `· ${row.seatNumber}` : ''}</td>
                    <td className="px-3 py-2">
                      <select
                        disabled={rosterData?.finalized || !canUpdate}
                        value={attDraft[row.studentId] || 'present'}
                        onChange={(e) => setAttDraft((d) => ({ ...d, [row.studentId]: e.target.value }))}
                        className="border rounded px-2 py-1 text-xs"
                      >
                        {ATT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    </td>
                    {rosterData?.finalized && canApprove && (
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => setCorrModal({ open: true, studentId: row.studentId, roll: row.rollNumber, toStatus: row.status, reason: '' })}
                          className="inline-flex items-center gap-1 text-primary-600 hover:underline font-medium"
                        >
                          <Edit3 size={12} /> Correct
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {(rosterData?.roster?.length || 0) === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-500">No approved eligible candidates for this schedule.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'incidents' && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-600 font-medium">
              Confidential Unfair-Means / Exam Incident Log (committee review only; never auto-fails official results)
            </span>
            {canCreate && activeScheduleId && uniqueStudents.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstStu: any = uniqueStudents[0];
                  setIncForm({ studentId: String(firstStu?._id || ''), severity: 'medium', category: 'copying', roomName: '', description: '', seizedItems: '' });
                  setIncModal(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                <Plus size={14} /> Report Incident
              </button>
            )}
          </div>
          <div className="divide-y border rounded-lg">
            {(incData?.items || []).map((inc: any) => (
              <div key={inc._id} className="p-3 flex flex-wrap items-start justify-between gap-2 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Badge variant={inc.severity === 'critical' || inc.severity === 'high' ? 'danger' : 'warning'}>{inc.severity}</Badge>
                    <span className="font-semibold text-navy uppercase">{inc.category}</span>
                    <span className="font-mono text-gray-600">{inc.studentId?.rollNumber || ''}</span>
                    <Badge variant={inc.status === 'resolved' ? 'success' : 'info'}>{inc.status}</Badge>
                  </div>
                  <p className="text-gray-700">{inc.description}</p>
                  {inc.committeeDecision && <p className="text-gray-500">Decision ({inc.actionRecommended}): {inc.committeeDecision}</p>}
                </div>
                {canApprove && (
                  <button
                    type="button"
                    onClick={() => setRevIncModal({ open: true, id: inc._id, status: 'resolved', committeeDecision: inc.committeeDecision || '', actionRecommended: inc.actionRecommended || 'warning' })}
                    className="px-2.5 py-1 rounded border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Committee Review
                  </button>
                )}
              </div>
            ))}
            {(incData?.items?.length || 0) === 0 && (
              <p className="p-6 text-center text-xs text-gray-500">No examination incidents logged for this session.</p>
            )}
          </div>
        </div>
      )}

      {tab === 'booklets' && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-600 font-medium">Serial Answer Booklet Bundles & Reconciliation</span>
            {canCreate && activeScheduleId && (
              <button
                type="button"
                onClick={() => setBkModal(true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700"
              >
                <Plus size={14} /> Issue Booklet Bundle
              </button>
            )}
          </div>
            <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="px-3 py-2">Series & Range</th>
                  <th className="px-3 py-2">Paper / Room</th>
                  <th className="px-3 py-2">Allocated</th>
                  <th className="px-3 py-2">Discrepancy</th>
                  <th className="px-3 py-2">Reconciled</th>
                  {canUpdate && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {(bkData?.items || []).map((b: any) => (
                  <tr key={b._id}>
                    <td className="px-3 py-2 font-mono font-semibold text-navy">{b.seriesPrefix} {b.serialStart}–{b.serialEnd}</td>
                    <td className="px-3 py-2">{b.examScheduleId?.courseId?.code || ''} · {b.roomName}</td>
                    <td className="px-3 py-2">{b.totalAllocated}</td>
                    <td className="px-3 py-2">{b.discrepancyCount}</td>
                    <td className="px-3 py-2"><Badge variant={b.reconciled ? 'success' : 'warning'}>{b.reconciled ? 'Reconciled' : 'Open'}</Badge></td>
                    {canUpdate && (
                      <td className="px-3 py-2 text-right space-x-2">
                        {!b.reconciled && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setBkUsageModal({
                                  open: true,
                                  id: b._id,
                                  rangeLabel: `${b.seriesPrefix} ${b.serialStart}–${b.serialEnd}`,
                                  serialNumbersText: String(b.serialStart),
                                  status: 'issued',
                                  studentId: '',
                                  remarks: '',
                                })
                              }
                              className="text-primary-700 hover:underline font-medium"
                            >
                              Mark Usage
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setBkReconcileModal({
                                  open: true,
                                  id: b._id,
                                  rangeLabel: `${b.seriesPrefix} ${b.serialStart}–${b.serialEnd}`,
                                  notes: '',
                                })
                              }
                              className="text-emerald-700 hover:underline font-medium"
                            >
                              Reconcile
                            </button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {(bkData?.items?.length || 0) === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500">No answer booklet bundles issued for this session.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'accommodations' && (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-600 font-medium">
              Operational Special Arrangements (medical documents strictly omitted from seating/faculty views)
            </span>
            {canCreate && uniqueStudents.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const firstStu: any = uniqueStudents[0];
                  setAccForm({ studentId: String(firstStu?._id || ''), arrangementType: 'extra_time_minutes', extraMinutes: 30, scribeName: '', operationalInstructions: '' });
                  setAccModal(true);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700"
              >
                <Plus size={14} /> Add Accommodation
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-gray-50 text-gray-600">
                <tr>
                  <th className="px-3 py-2">Candidate</th>
                  <th className="px-3 py-2">Arrangement</th>
                  <th className="px-3 py-2">Operational Instructions</th>
                  <th className="px-3 py-2">Status</th>
                  {canApprove && <th className="px-3 py-2 text-right">Decision</th>}
                </tr>
              </thead>
              <tbody className="divide-y">
                {(accData?.items || []).map((a: any) => (
                  <tr key={a._id}>
                    <td className="px-3 py-2 font-mono">{a.studentId?.rollNumber || String(a.studentId)}</td>
                    <td className="px-3 py-2 capitalize">{String(a.arrangementType).replace(/_/g, ' ')} {a.extraMinutes ? `(+${a.extraMinutes}m)` : ''}</td>
                    <td className="px-3 py-2 text-gray-600">{a.operationalInstructions || '—'}</td>
                    <td className="px-3 py-2"><Badge variant={a.status === 'approved' ? 'success' : a.status === 'rejected' ? 'danger' : 'warning'}>{a.status}</Badge></td>
                    {canApprove && (
                      <td className="px-3 py-2 text-right space-x-2">
                        {a.status === 'requested' && (
                          <>
                            <button type="button" onClick={() => decideAccMut.mutate({ id: a._id, decision: 'approved' })} className="text-emerald-700 hover:underline font-medium">Approve</button>
                            <button type="button" onClick={() => decideAccMut.mutate({ id: a._id, decision: 'rejected' })} className="text-red-600 hover:underline font-medium">Reject</button>
                          </>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {(accData?.items?.length || 0) === 0 && (
                  <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-500">No operational accommodations recorded for this session.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Attendance Correction Modal */}
      <Modal open={corrModal.open} onClose={() => setCorrModal((s) => ({ ...s, open: false }))} title={`Correct Attendance (${corrModal.roll})`}>
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">New Status</label>
            <select value={corrModal.toStatus} onChange={(e) => setCorrModal((s) => ({ ...s, toStatus: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {ATT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Audit Reason *</label>
            <input value={corrModal.reason} onChange={(e) => setCorrModal((s) => ({ ...s, reason: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="Signed hall verification slip / error reason" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setCorrModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={corrAttMut.isPending || corrModal.reason.trim().length < 3} onClick={() => corrAttMut.mutate()} className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold">Apply Correction</button>
          </div>
        </div>
      </Modal>

      {/* Report Incident Modal */}
      <Modal open={incModal} onClose={() => setIncModal(false)} title="Log Confidential Examination Incident">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Candidate</label>
            <select value={incForm.studentId} onChange={(e) => setIncForm((f) => ({ ...f, studentId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {uniqueStudents.map((s: any) => <option key={s._id} value={s._id}>{s.rollNumber || s._id}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Severity</label>
              <select value={incForm.severity} onChange={(e) => setIncForm((f) => ({ ...f, severity: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Category</label>
              <select value={incForm.category} onChange={(e) => setIncForm((f) => ({ ...f, category: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="copying">Copying</option><option value="electronic_device">Electronic Device</option><option value="impersonation">Impersonation</option><option value="disturbance">Disturbance</option><option value="other">Other</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Hall / Room (Optional)</label>
              <input value={incForm.roomName} onChange={(e) => setIncForm((f) => ({ ...f, roomName: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="e.g. A101" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Seized Items (Optional)</label>
              <input value={incForm.seizedItems} onChange={(e) => setIncForm((f) => ({ ...f, seizedItems: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="e.g. Handwritten slip" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Description *</label>
            <textarea rows={3} value={incForm.description} onChange={(e) => setIncForm((f) => ({ ...f, description: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setIncModal(false)} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={reportIncMut.isPending || incForm.description.trim().length < 5} onClick={() => reportIncMut.mutate()} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold">Submit Report</button>
          </div>
        </div>
      </Modal>

      {/* Review Incident Modal */}
      <Modal open={revIncModal.open} onClose={() => setRevIncModal((s) => ({ ...s, open: false }))} title="Committee Incident Review">
        <div className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Resolution Status</label>
              <select value={revIncModal.status} onChange={(e) => setRevIncModal((s) => ({ ...s, status: e.target.value as any }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="under_review">Under Review</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Recommended Action</label>
              <select value={revIncModal.actionRecommended} onChange={(e) => setRevIncModal((s) => ({ ...s, actionRecommended: e.target.value as any }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="none">None</option><option value="warning">Formal Warning</option><option value="refer_to_committee">Refer to Committee</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Committee Decision Notes</label>
            <textarea rows={3} value={revIncModal.committeeDecision} onChange={(e) => setRevIncModal((s) => ({ ...s, committeeDecision: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setRevIncModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={reviewIncMut.isPending} onClick={() => reviewIncMut.mutate()} className="px-3 py-1.5 rounded-lg bg-navy text-white text-xs font-semibold">Record Decision</button>
          </div>
        </div>
      </Modal>

      {/* Issue Booklet Modal */}
      <Modal open={bkModal} onClose={() => setBkModal(false)} title="Issue Answer Booklet Bundle">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Room Name</label>
            <input value={bkForm.roomName} onChange={(e) => setBkForm((f) => ({ ...f, roomName: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Series Prefix</label>
              <input value={bkForm.seriesPrefix} onChange={(e) => setBkForm((f) => ({ ...f, seriesPrefix: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Serial Start</label>
              <input type="number" value={bkForm.serialStart} onChange={(e) => setBkForm((f) => ({ ...f, serialStart: Number(e.target.value) }))} className="w-full border rounded-lg px-3 py-1.5" />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Serial End</label>
              <input type="number" value={bkForm.serialEnd} onChange={(e) => setBkForm((f) => ({ ...f, serialEnd: Number(e.target.value) }))} className="w-full border rounded-lg px-3 py-1.5" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBkModal(false)} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={issueBkMut.isPending} onClick={() => issueBkMut.mutate()} className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold">Issue Bundle</button>
          </div>
        </div>
      </Modal>

      {/* Accommodation Modal */}
      <Modal open={accModal} onClose={() => setAccModal(false)} title="Configure Operational Exam Accommodation">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Candidate</label>
            <select value={accForm.studentId} onChange={(e) => setAccForm((f) => ({ ...f, studentId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {uniqueStudents.map((s: any) => <option key={s._id} value={s._id}>{s.rollNumber || s._id}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Arrangement Type</label>
              <select value={accForm.arrangementType} onChange={(e) => setAccForm((f) => ({ ...f, arrangementType: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="extra_time_minutes">Extra Time</option><option value="ground_floor_room">Ground Floor Room</option><option value="scribe">Scribe</option><option value="separate_room">Separate Room</option><option value="enlarged_print">Enlarged Print</option><option value="assistive_device">Assistive Device</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Extra Minutes</label>
              <input type="number" min={0} max={180} value={accForm.extraMinutes} onChange={(e) => setAccForm((f) => ({ ...f, extraMinutes: Number(e.target.value) }))} className="w-full border rounded-lg px-3 py-1.5" />
            </div>
          </div>
          {accForm.arrangementType === 'scribe' && (
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Scribe Name</label>
              <input value={accForm.scribeName} onChange={(e) => setAccForm((f) => ({ ...f, scribeName: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="Authorized scribe full name" />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Operational Instructions (No Medical Evidence)</label>
            <input value={accForm.operationalInstructions} onChange={(e) => setAccForm((f) => ({ ...f, operationalInstructions: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="e.g. Ground floor accessible bench + 30 min compensatory time" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setAccModal(false)} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={saveAccMut.isPending} onClick={() => saveAccMut.mutate()} className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold">Save Arrangement</button>
          </div>
        </div>
      </Modal>

      {/* Record Booklet Usage Modal */}
      <Modal open={bkUsageModal.open} onClose={() => setBkUsageModal((s) => ({ ...s, open: false }))} title={`Mark Usage · ${bkUsageModal.rangeLabel}`}>
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Serial Numbers or Range (e.g. 1001 or 1001-1010)</label>
            <input value={bkUsageModal.serialNumbersText} onChange={(e) => setBkUsageModal((s) => ({ ...s, serialNumbersText: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Status</label>
              <select value={bkUsageModal.status} onChange={(e) => setBkUsageModal((s) => ({ ...s, status: e.target.value as any }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="issued">Issued to Student</option>
                <option value="returned">Returned</option>
                <option value="damaged">Damaged</option>
                <option value="missing">Missing</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1">Student (Optional)</label>
              <select value={bkUsageModal.studentId} onChange={(e) => setBkUsageModal((s) => ({ ...s, studentId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
                <option value="">Unspecified</option>
                {uniqueStudents.map((s: any) => <option key={s._id} value={s._id}>{s.rollNumber || s._id}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Remarks</label>
            <input value={bkUsageModal.remarks} onChange={(e) => setBkUsageModal((s) => ({ ...s, remarks: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBkUsageModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={recordUsageBkMut.isPending} onClick={() => recordUsageBkMut.mutate()} className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold">Save Usage</button>
          </div>
        </div>
      </Modal>

      {/* Reconcile Booklet Modal */}
      <Modal open={bkReconcileModal.open} onClose={() => setBkReconcileModal((s) => ({ ...s, open: false }))} title={`Reconcile Bundle · ${bkReconcileModal.rangeLabel}`}>
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Reconciliation / Discrepancy Notes</label>
            <textarea rows={3} value={bkReconcileModal.notes} onChange={(e) => setBkReconcileModal((s) => ({ ...s, notes: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="Provide discrepancy justification if any issued/missing booklets remain" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setBkReconcileModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button type="button" disabled={reconcileBkMut.isPending} onClick={() => reconcileBkMut.mutate()} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold">Confirm Reconcile</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
