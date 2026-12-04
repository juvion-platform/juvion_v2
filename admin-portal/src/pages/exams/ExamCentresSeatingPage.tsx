import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Grid, ArrowLeftRight, CheckCircle2, FileDown, Trash2, Plus } from 'lucide-react';
import {
  listExamSessions,
  listSessionTimetables,
  listSessionCentres,
  allocateSessionCentres,
  releaseSessionCentre,
  listSessionSeatingPlans,
  generateSessionSeatingPlan,
  swapSeatingAssignments,
  finalizeSeatingPlan,
  downloadSeatingExport,
} from '../../services/exams';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

export default function ExamCentresSeatingPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');
  const canDelete = usePermission('academics', 'delete', 'exams');

  const [tab, setTab] = useState<'seating' | 'centres'>('seating');
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [respectAccommodations, setRespectAccommodations] = useState(true);
  const [templateId, setTemplateId] = useState('');
  const [roomIdPick, setRoomIdPick] = useState('');
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapForm, setSwapForm] = useState({ fromPlanId: '', fromSeatNumber: '', toPlanId: '', toSeatNumber: '', reason: '' });

  const { data: sessData } = useQuery({
    queryKey: ['exam-sessions-p3-dd'],
    queryFn: () => listExamSessions({ limit: 50 }),
  });
  const sessions = sessData?.items || [];
  const activeSessionId = selectedSessionId || sessions[0]?._id || '';

  const { data: ttData } = useQuery({
    queryKey: ['exam-timetables-p3', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionTimetables({ examSessionId: activeSessionId }),
  });
  const schedules = (ttData?.items || []).filter((s: any) => ['approved', 'scheduled', 'conducted'].includes(s.status));
  const activeScheduleId = selectedScheduleId || schedules[0]?._id || '';

  const { data: centresData } = useQuery({
    queryKey: ['exam-centres', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionCentres(activeSessionId),
  });

  const { data: seatingData, isLoading: seatingLoading } = useQuery({
    queryKey: ['exam-seating', activeSessionId, activeScheduleId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionSeatingPlans({ examSessionId: activeSessionId, examScheduleId: activeScheduleId || undefined }),
  });

  const allocMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      allocateSessionCentres({
        examSessionId: activeSessionId,
        ...(templateId ? { centreTemplateId: templateId } : {}),
        ...(roomIdPick ? { allocations: [{ examRoomId: roomIdPick }] } : {}),
      }),
    onSuccess: (res: any) => {
      toast.success(`Allocated ${res.allocatedCount} room(s) to session`);
      setTemplateId('');
      setRoomIdPick('');
      qc.invalidateQueries({ queryKey: ['exam-centres', activeSessionId] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to allocate rooms'),
  });

  const releaseMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => releaseSessionCentre(id),
    onSuccess: () => {
      toast.success('Centre allocation released');
      qc.invalidateQueries({ queryKey: ['exam-centres', activeSessionId] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Cannot release centre room'),
  });

  const genSeatingMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      generateSessionSeatingPlan({
        examSessionId: activeSessionId,
        examScheduleId: activeScheduleId,
        respectAccommodations,
      }),
    onSuccess: (res: any) => {
      if (res.unassignedCount > 0) {
        toast.warning(`Assigned ${res.totalAssigned}/${res.totalEligibleStudents} students; ${res.unassignedCount} unassigned (capacity shortage)`);
      } else {
        toast.success(`Generated seating across ${res.plans?.length || 0} room(s) (${res.totalAssigned} seats)`);
      }
      qc.invalidateQueries({ queryKey: ['exam-seating'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to generate seating plan'),
  });

  const swapMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => swapSeatingAssignments(swapForm),
    onSuccess: () => {
      toast.success('Seats swapped successfully');
      setSwapOpen(false);
      setSwapForm({ fromPlanId: '', fromSeatNumber: '', toPlanId: '', toSeatNumber: '', reason: '' });
      qc.invalidateQueries({ queryKey: ['exam-seating'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to swap seats'),
  });

  const finalizeMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => finalizeSeatingPlan(id),
    onSuccess: () => {
      toast.success('Seating plan finalized and published');
      qc.invalidateQueries({ queryKey: ['exam-seating'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to finalize seating plan'),
  });

  const handleExport = async (format: 'pdf' | 'csv') => {
    if (!activeScheduleId) return;
    try {
      const blob = await downloadSeatingExport(activeScheduleId, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `seating-plan.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      let msg = `Failed to export ${format.toUpperCase()}`;
      try {
        const data = e?.response?.data;
        if (data instanceof Blob) msg = JSON.parse(await data.text())?.error || msg;
        else if (data?.error) msg = data.error;
      } catch {
        // Keep fallback error
      }
      toast.error(msg);
    }
  };

  const plans = seatingData?.items || [];
  const allocations = centresData?.allocations || [];
  const availRooms = centresData?.availableRooms || [];
  const templates = centresData?.templates || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy flex items-center gap-2">
            <Grid size={22} className="text-primary-600" />
            Centres & Seating Plans
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Allocate master exam centres per session, generate grid seating with accommodation priority, swap seats, and publish.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('seating')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === 'seating' ? 'bg-navy text-white' : 'bg-white border border-gray-200 text-gray-700'}`}
          >
            Seating Grids
          </button>
          <button
            type="button"
            onClick={() => setTab('centres')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium ${tab === 'centres' ? 'bg-navy text-white' : 'bg-white border border-gray-200 text-gray-700'}`}
          >
            Session Centres ({allocations.length})
          </button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-wrap items-end gap-3">
        <div className="min-w-[220px] flex-1">
          <label className="block text-xs font-medium text-gray-600 mb-1">Examination Session</label>
          <select
            aria-label="Examination Session"
            value={activeSessionId}
            onChange={(e) => {
              setSelectedSessionId(e.target.value);
              setSelectedScheduleId('');
            }}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            {sessions.map((s: any) => (
              <option key={s._id} value={s._id}>{s.code} — {s.name}</option>
            ))}
          </select>
        </div>

        {tab === 'seating' && (
          <>
            <div className="min-w-[240px] flex-1">
              <label className="block text-xs font-medium text-gray-600 mb-1">Approved / Scheduled Paper</label>
              <select
                aria-label="Scheduled Exam"
                value={activeScheduleId}
                onChange={(e) => setSelectedScheduleId(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
              >
                {schedules.length === 0 ? <option value="">No approved/published papers</option> : null}
                {schedules.map((s: any) => (
                  <option key={s._id} value={s._id}>
                    {s.courseId?.code || 'COURSE'} — {new Date(s.date).toISOString().slice(0, 10)} ({s.startTime})
                  </option>
                ))}
              </select>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-700 pb-2">
              <input
                type="checkbox"
                checked={respectAccommodations}
                onChange={(e) => setRespectAccommodations(e.target.checked)}
              />
              Prioritize accessible rooms for accommodations
            </label>
            {canCreate && activeScheduleId && (
              <button
                type="button"
                disabled={genSeatingMut.isPending}
                onClick={() => genSeatingMut.mutate()}
                className="px-3.5 py-2 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700"
              >
                {genSeatingMut.isPending ? 'Generating...' : 'Generate Seating'}
              </button>
            )}
            {canUpdate && plans.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const first = plans[0];
                  setSwapForm({
                    fromPlanId: first._id,
                    fromSeatNumber: first.assignments?.[0]?.seatNumber || '',
                    toPlanId: plans[plans.length - 1]._id,
                    toSeatNumber: plans[plans.length - 1]?.assignments?.[1]?.seatNumber || first.assignments?.[1]?.seatNumber || '',
                    reason: '',
                  });
                  setSwapOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                <ArrowLeftRight size={14} /> Swap Seats
              </button>
            )}
            {plans.length > 0 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleExport('pdf')}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  <FileDown size={14} /> PDF
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  <FileDown size={14} /> CSV
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {tab === 'centres' ? (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-4">
          {canCreate && (
            <div className="flex flex-wrap items-end gap-3 border-b border-gray-100 pb-4">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Apply Centre Template</label>
                <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm">
                  <option value="">— Select template —</option>
                  {templates.map((t: any) => (
                    <option key={t._id} value={t._id}>{t.code} — {t.name} ({t.rooms?.length || 0} rooms)</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">Or Add Single Master Room</label>
                <select value={roomIdPick} onChange={(e) => setRoomIdPick(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm">
                  <option value="">— Select active room —</option>
                  {availRooms.map((r: any) => (
                    <option key={r._id} value={r._id}>{r.code} — {r.name} (cap {r.capacity}, floor {r.floor ?? 0})</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={allocMut.isPending || (!templateId && !roomIdPick)}
                onClick={() => allocMut.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 disabled:opacity-50"
              >
                <Plus size={14} /> Allocate to Session
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {allocations.map((a: any) => (
              <div key={a._id} className="border border-gray-200 rounded-lg p-3 flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm text-navy flex items-center gap-1.5">
                    <Building2 size={14} className="text-primary-600" />
                    {a.examRoomId?.code} — {a.examRoomId?.name}
                  </div>
                  <p className="text-xs text-gray-600 mt-1">
                    Capacity: <span className="font-medium">{a.allocatedCapacity}</span>/{a.examRoomId?.capacity} · Invigilators: {a.invigilatorsRequired}
                  </p>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <Badge variant={a.accessible ? 'success' : 'default'}>
                      {a.accessible ? 'Accessible / Ground' : `Floor ${a.examRoomId?.floor ?? 'N/A'}`}
                    </Badge>
                    {a.centreTemplateId && <Badge variant="info">{a.centreTemplateId.code}</Badge>}
                  </div>
                </div>
                {canDelete && (
                  <button
                    type="button"
                    aria-label="Release centre"
                    onClick={() => releaseMut.mutate(a._id)}
                    className="p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
            {allocations.length === 0 && (
              <p className="text-sm text-gray-500 col-span-full py-4 text-center">No centre rooms allocated to this session yet.</p>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {seatingLoading ? (
            <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">Loading seating plans...</div>
          ) : plans.length === 0 ? (
            <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">
              No seating plan generated for this paper yet. Allocate session centres (or room on timetable) and click Generate Seating.
            </div>
          ) : (
            plans.map((plan: any) => (
              <div key={plan._id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-navy text-base">{plan.roomName}</h3>
                    <p className="text-xs text-gray-500">
                      {plan.assignments?.length || 0} assigned of {plan.capacity} seats · Grid {plan.layout?.rows || '-'}×{plan.layout?.cols || '-'} · Rev v{plan.revisionNumber}
                      {plan.shortageCount > 0 ? <span className="text-red-600 font-semibold ml-2">({plan.shortageCount} shortage)</span> : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant={plan.status === 'published' ? 'success' : 'warning'}>{plan.status}</Badge>
                    {canApprove && plan.status === 'draft' && (
                      <button
                        type="button"
                        disabled={finalizeMut.isPending}
                        onClick={async () => {
                          const { confirmed } = await confirmAction({
                            title: 'Finalize & Publish Seating Plan',
                            message: `Finalize ${plan.roomName} (${plan.assignments?.length || 0} seats)?`,
                            confirmLabel: 'Finalize',
                          });
                          if (confirmed) finalizeMut.mutate(plan._id);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                      >
                        <CheckCircle2 size={14} /> Finalize
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                  {(plan.assignments || []).map((a: any) => (
                    <div key={a.seatNumber} className="border border-gray-200 rounded-lg p-2 bg-gray-50/60 text-xs">
                      <div className="font-mono font-semibold text-navy">{a.seatNumber}</div>
                      <div className="text-gray-700 truncate">{a.studentCode || a.studentId?.rollNumber || 'Student'}</div>
                      {a.accommodationApplied && (
                        <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px]">
                          {a.accommodationApplied}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <Modal open={swapOpen} onClose={() => setSwapOpen(false)} title="Swap Assigned Seats">
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">From Plan</label>
            <select value={swapForm.fromPlanId} onChange={(e) => setSwapForm((f) => ({ ...f, fromPlanId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {plans.map((p: any) => <option key={p._id} value={p._id}>{p.roomName}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">From Seat #</label>
            <input value={swapForm.fromSeatNumber} onChange={(e) => setSwapForm((f) => ({ ...f, fromSeatNumber: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="e.g. HALL1-R1C1" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">To Plan</label>
            <select value={swapForm.toPlanId} onChange={(e) => setSwapForm((f) => ({ ...f, toPlanId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {plans.map((p: any) => <option key={p._id} value={p._id}>{p.roomName}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">To Seat #</label>
            <input value={swapForm.toSeatNumber} onChange={(e) => setSwapForm((f) => ({ ...f, toSeatNumber: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="e.g. HALL1-R1C2" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Reason *</label>
            <input value={swapForm.reason} onChange={(e) => setSwapForm((f) => ({ ...f, reason: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="Reason for manual seat adjustment" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSwapOpen(false)} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button
              type="button"
              disabled={swapMut.isPending || swapForm.reason.trim().length < 3}
              onClick={() => swapMut.mutate()}
              className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              Confirm Swap
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
