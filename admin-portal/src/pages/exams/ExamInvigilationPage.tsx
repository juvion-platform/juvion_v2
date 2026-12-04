import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserCheck, RefreshCw, CheckCircle2, Plus } from 'lucide-react';
import {
  listExamSessions,
  listSessionTimetables,
  listSessionInvigilation,
  generateSessionInvigilation,
  assignOrReplaceDuty,
  publishInvigilationRoster,
} from '../../services/exams';
import { listFaculty } from '../../services/people';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

export default function ExamInvigilationPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState('');
  const [maxDuties, setMaxDuties] = useState(4);
  const [assignModal, setAssignModal] = useState<{ open: boolean; examScheduleId: string; roomName: string; oldFacultyId?: string; role: 'chief' | 'assistant' | 'flying_squad'; newFacultyId: string; reason: string }>({
    open: false,
    examScheduleId: '',
    roomName: '',
    role: 'assistant',
    newFacultyId: '',
    reason: '',
  });

  const { data: sessData } = useQuery({ queryKey: ['exam-sessions-inv'], queryFn: () => listExamSessions({ limit: 50 }) });
  const sessions = sessData?.items || [];
  const activeSessionId = selectedSessionId || sessions[0]?._id || '';

  const { data: ttData } = useQuery({
    queryKey: ['exam-timetables-inv', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionTimetables({ examSessionId: activeSessionId }),
  });
  const schedules = (ttData?.items || []).filter((s: any) => ['approved', 'scheduled', 'conducted'].includes(s.status));
  const activeScheduleId = selectedScheduleId || schedules[0]?._id || '';

  const { data: rosterData, isLoading } = useQuery({
    queryKey: ['exam-invigilation', activeSessionId, selectedScheduleId],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionInvigilation({ examSessionId: activeSessionId, examScheduleId: selectedScheduleId || undefined }),
  });

  const { data: facData } = useQuery({
    queryKey: ['faculty-inv-dd'],
    queryFn: () => listFaculty(1, 100),
  });
  const facultyList = facData?.items || [];

  const genMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      generateSessionInvigilation({
        examSessionId: activeSessionId,
        examScheduleId: activeScheduleId,
        maxDutiesPerFaculty: maxDuties,
      }),
    onSuccess: (res: any) => {
      toast.success(`Generated invigilation roster (${res.duties?.length || 0} assignments)`);
      qc.invalidateQueries({ queryKey: ['exam-invigilation'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to generate invigilation roster'),
  });

  const assignMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      assignOrReplaceDuty({
        examScheduleId: assignModal.examScheduleId,
        roomName: assignModal.roomName,
        ...(assignModal.oldFacultyId ? { oldFacultyId: assignModal.oldFacultyId } : {}),
        newFacultyId: assignModal.newFacultyId,
        role: assignModal.role,
        reason: assignModal.reason,
      }),
    onSuccess: () => {
      toast.success('Invigilation duty saved cleanly');
      setAssignModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-invigilation'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to assign invigilator'),
  });

  const pubMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => publishInvigilationRoster(id, { notifyFaculty: true }),
    onSuccess: () => {
      toast.success('Invigilation roster published');
      qc.invalidateQueries({ queryKey: ['exam-invigilation'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to publish invigilation roster'),
  });

  const rosters = rosterData?.items || [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-navy flex items-center gap-2">
          <UserCheck size={22} className="text-primary-600" />
          Invigilation & Faculty Duties
        </h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Generate clash-free and leave-aware invigilation rosters per paper, handle replacements with full history, and publish.
        </p>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm flex flex-wrap items-end gap-3">
        <div className="min-w-[200px] flex-1">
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
            {sessions.map((s: any) => <option key={s._id} value={s._id}>{s.code} — {s.name}</option>)}
          </select>
        </div>

        <div className="min-w-[220px] flex-1">
          <label className="block text-xs font-medium text-gray-600 mb-1">Scheduled Paper</label>
          <select
            aria-label="Scheduled Paper"
            value={selectedScheduleId}
            onChange={(e) => setSelectedScheduleId(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          >
            {schedules.length === 0 ? (
              <option value="">No approved/scheduled papers</option>
            ) : (
              <option value="">All Scheduled Papers ({schedules.length})</option>
            )}
            {schedules.map((s: any) => (
              <option key={s._id} value={s._id}>
                {s.courseId?.code || 'COURSE'} — {new Date(s.date).toISOString().slice(0, 10)} ({s.startTime})
              </option>
            ))}
          </select>
        </div>

        <div className="w-28">
          <label className="block text-xs font-medium text-gray-600 mb-1">Max Duties/Fac</label>
          <input
            type="number"
            min={1}
            max={20}
            value={maxDuties}
            onChange={(e) => setMaxDuties(Number(e.target.value) || 4)}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>

        {canCreate && activeScheduleId && (
          <button
            type="button"
            disabled={genMut.isPending}
            onClick={() => genMut.mutate()}
            className="px-3.5 py-2 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700"
          >
            {genMut.isPending ? 'Generating...' : 'Auto-Generate Roster'}
          </button>
        )}
      </div>

      {isLoading ? (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">Loading invigilation rosters...</div>
      ) : rosters.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-xl p-8 text-center text-sm text-gray-500">
          No invigilation roster generated for this session/paper yet.
        </div>
      ) : (
        <div className="space-y-4">
          {rosters.map((r: any) => (
            <div key={r._id} className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-navy">
                    {r.examScheduleId?.courseId?.code} — {r.examScheduleId?.courseId?.name}
                  </h3>
                  <p className="text-xs text-gray-500">
                    {r.examScheduleId?.date ? new Date(r.examScheduleId.date).toISOString().slice(0, 10) : ''} ({r.examScheduleId?.startTime}–{r.examScheduleId?.endTime}) · Rev v{r.revisionNumber}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={r.status === 'published' ? 'success' : 'warning'}>{r.status}</Badge>
                  {canUpdate && (
                    <button
                      type="button"
                      onClick={() =>
                        setAssignModal({
                          open: true,
                          examScheduleId: r.examScheduleId?._id || r.examScheduleId,
                          roomName: r.duties?.[0]?.roomName || r.examScheduleId?.venue || 'Main Hall',
                          role: 'assistant',
                          newFacultyId: facultyList[0]?._id || '',
                          reason: '',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <Plus size={13} /> Add Duty
                    </button>
                  )}
                  {canApprove && r.status === 'draft' && (
                    <button
                      type="button"
                      disabled={pubMut.isPending}
                      onClick={async () => {
                        const { confirmed } = await confirmAction({
                          title: 'Publish Invigilation Roster',
                          message: `Publish ${r.duties?.length || 0} invigilation duties to faculty portals?`,
                          confirmLabel: 'Publish',
                        });
                        if (confirmed) pubMut.mutate(r._id);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                    >
                      <CheckCircle2 size={14} /> Publish Roster
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="px-3 py-2">Room</th>
                      <th className="px-3 py-2">Faculty</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="px-3 py-2">Status</th>
                      {canUpdate && <th className="px-3 py-2 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(r.duties || []).map((d: any, idx: number) => (
                      <tr key={`${d.facultyId?._id || d.facultyId}-${idx}`}>
                        <td className="px-3 py-2 font-medium text-gray-800">{d.roomName}</td>
                        <td className="px-3 py-2">
                          {d.facultyId?.personId?.name || d.facultyId?.employeeCode || String(d.facultyId)} ({d.facultyId?.employeeCode || ''})
                        </td>
                        <td className="px-3 py-2 capitalize">{String(d.role).replace('_', ' ')}</td>
                        <td className="px-3 py-2"><Badge variant="info">{d.status || 'assigned'}</Badge></td>
                        {canUpdate && (
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setAssignModal({
                                  open: true,
                                  examScheduleId: r.examScheduleId?._id || r.examScheduleId,
                                  roomName: d.roomName,
                                  oldFacultyId: d.facultyId?._id || d.facultyId,
                                  role: d.role,
                                  newFacultyId: facultyList[0]?._id || '',
                                  reason: '',
                                })
                              }
                              className="inline-flex items-center gap-1 text-primary-600 hover:underline font-medium"
                            >
                              <RefreshCw size={12} /> Replace
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {(r.replacementHistory || []).length > 0 && (
                <div className="border-t pt-2 text-[11px] text-gray-500">
                  <span className="font-semibold text-gray-700">Replacement Audit Trail: </span>
                  {r.replacementHistory.map((h: any, idx: number) => (
                    <span key={idx} className="mr-3">
                      [{h.roomName}: {h.oldFacultyId?.employeeCode || 'prev'} → {h.newFacultyId?.employeeCode || 'new'} — “{h.reason}”]
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={assignModal.open} onClose={() => setAssignModal((s) => ({ ...s, open: false }))} title={assignModal.oldFacultyId ? 'Replace Invigilator' : 'Assign Invigilator'}>
        <div className="space-y-3 text-sm">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Room Name</label>
            <input value={assignModal.roomName} onChange={(e) => setAssignModal((s) => ({ ...s, roomName: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" />
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Faculty Member</label>
            <select value={assignModal.newFacultyId} onChange={(e) => setAssignModal((s) => ({ ...s, newFacultyId: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5">
              {facultyList.map((f: any) => (
                <option key={f._id} value={f._id}>{f.employeeCode} — {f.designation} ({f.personId?.name || 'Faculty'})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Duty Role</label>
            <select value={assignModal.role} onChange={(e) => setAssignModal((s) => ({ ...s, role: e.target.value as any }))} className="w-full border rounded-lg px-3 py-1.5">
              <option value="chief">Chief Superintendent / Hall Lead</option>
              <option value="assistant">Assistant Invigilator</option>
              <option value="flying_squad">Flying Squad</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Reason *</label>
            <input value={assignModal.reason} onChange={(e) => setAssignModal((s) => ({ ...s, reason: e.target.value }))} className="w-full border rounded-lg px-3 py-1.5" placeholder="Faculty availability / swap reason" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAssignModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button
              type="button"
              disabled={assignMut.isPending || assignModal.reason.trim().length < 3 || !assignModal.newFacultyId}
              onClick={() => assignMut.mutate()}
              className="px-3 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold disabled:opacity-50"
            >
              Save Duty
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
