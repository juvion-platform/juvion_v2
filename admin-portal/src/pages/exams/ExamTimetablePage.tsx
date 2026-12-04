import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarDays, Plus, Sparkles, CheckCircle2, Globe, FileEdit, Ban, Download, Table, Grid,
} from 'lucide-react';
import {
  listExamSessions,
  listSessionTimetables,
  createTimetableDraft,
  autoGenerateTimetableDrafts,
  approveTimetableSchedule,
  publishTimetableSchedule,
  revisePublishedTimetable,
  cancelTimetableSchedule,
  downloadTimetableExport,
} from '../../services/exams';
import { listExamRooms } from '../../services/exam-config';
import { listCourses, listSemesters } from '../../services/academics';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

const STATUS_BADGE: Record<string, string> = {
  draft: 'warning',
  approved: 'info',
  scheduled: 'success',
  conducted: 'teal',
  cancelled: 'danger',
};

const inp =
  'w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamTimetablePage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [examSessionId, setExamSessionId] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'calendar'>('table');

  const [draftOpen, setDraftOpen] = useState(false);
  const [draftForm, setDraftForm] = useState({
    semesterId: '',
    courseId: '',
    date: '',
    startTime: '09:30',
    endTime: '12:30',
    roomId: '',
  });

  const [reviseRow, setReviseRow] = useState<any>(null);
  const [reviseForm, setReviseForm] = useState({ date: '', startTime: '', endTime: '', roomId: '', reason: '' });

  const { data: sessionsData } = useQuery({
    queryKey: ['exam-sessions', 'dropdown'],
    queryFn: () => listExamSessions({ page: 1, limit: 50 }),
  });

  useEffect(() => {
    if (!examSessionId && sessionsData?.items?.length) {
      const s = sessionsData.items.find((x: any) => x.status === 'registration_open') || sessionsData.items[0];
      setExamSessionId(s._id);
      setDraftForm((f) => ({
        ...f,
        semesterId: s.semesterIds?.[0]?._id || s.semesterIds?.[0] || '',
        date: s.examStartDate ? String(s.examStartDate).slice(0, 10) : '',
      }));
    }
  }, [examSessionId, sessionsData]);

  const { data, isLoading } = useQuery({
    queryKey: ['exam-timetables', examSessionId],
    enabled: Boolean(examSessionId),
    queryFn: () => listSessionTimetables({ examSessionId }),
  });

  const { data: coursesData } = useQuery({ queryKey: ['academics', 'courses', 'dd'], queryFn: () => listCourses(1, 100) });
  const { data: semsData } = useQuery({ queryKey: ['academics', 'semesters', 'dd'], queryFn: () => listSemesters(1, 50) });
  const { data: roomsData } = useQuery({ queryKey: ['exam-rooms', 'dd'], queryFn: () => listExamRooms(1, 50) });

  const createDraftMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      createTimetableDraft({
        examSessionId,
        semesterId: draftForm.semesterId,
        courseId: draftForm.courseId,
        date: new Date(`${draftForm.date}T00:00:00Z`).toISOString(),
        startTime: draftForm.startTime,
        endTime: draftForm.endTime,
        ...(draftForm.roomId ? { roomId: draftForm.roomId } : {}),
      }),
    onSuccess: () => {
      toast.success('Clash-free timetable draft added');
      setDraftOpen(false);
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Could not create draft'),
  });

  const autoGenMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      autoGenerateTimetableDrafts({
        examSessionId,
        slots: [
          { startTime: '09:30', endTime: '12:30' },
          { startTime: '14:00', endTime: '17:00' },
        ],
        skipWeekends: true,
      }),
    onSuccess: (res: any) => {
      toast.success(`Generated ${res.createdCount ?? 0} draft slot(s) cleanly`);
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Auto-generation failed'),
  });

  const approveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => approveTimetableSchedule(id),
    onSuccess: () => {
      toast.success('Schedule approved');
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Approval failed'),
  });

  const publishMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => publishTimetableSchedule(id),
    onSuccess: () => {
      toast.success('Schedule published');
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Publication failed'),
  });

  const reviseMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      revisePublishedTimetable(reviseRow._id, {
        ...(reviseForm.date ? { date: new Date(`${reviseForm.date}T00:00:00Z`).toISOString() } : {}),
        ...(reviseForm.startTime ? { startTime: reviseForm.startTime } : {}),
        ...(reviseForm.endTime ? { endTime: reviseForm.endTime } : {}),
        ...(reviseForm.roomId ? { roomId: reviseForm.roomId } : {}),
        reason: reviseForm.reason,
        notifyStudents: true,
      }),
    onSuccess: () => {
      toast.success('Published schedule revised; students notified');
      setReviseRow(null);
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Revision failed'),
  });

  const cancelMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, reason }: { id: string; reason: string }) => cancelTimetableSchedule(id, reason),
    onSuccess: () => {
      toast.success('Schedule cancelled & reservation slot released');
      qc.invalidateQueries({ queryKey: ['exam-timetables'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Cancellation failed'),
  });

  async function handleExport(format: 'pdf' | 'csv') {
    try {
      const blob = await downloadTimetableExport(examSessionId, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `exam-timetable.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(e?.response?.data?.error || `Failed to export ${format.toUpperCase()}`);
    }
  }

  const items: any[] = data?.items || [];

  const groupedByDate = items.reduce((acc: Record<string, any[]>, row) => {
    const dk = new Date(row.date).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    (acc[dk] ||= []).push(row);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <CalendarDays size={22} className="text-indigo-600" /> Examination Timetable
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Draft, auto-generate, approve, and publish clash-free examination datesheets with student/room/invigilator CAS reservation protection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {examSessionId && (
            <>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-gray-300 bg-white rounded-lg text-xs font-medium hover:bg-gray-50"
              >
                <Download size={13} /> Export PDF
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-gray-300 bg-white rounded-lg text-xs font-medium hover:bg-gray-50"
              >
                <Download size={13} /> Export CSV
              </button>
            </>
          )}
          {canCreate && examSessionId && (
            <>
              <button
                type="button"
                onClick={() => autoGenMut.mutate()}
                disabled={autoGenMut.isPending}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-indigo-300 text-indigo-700 bg-indigo-50 rounded-lg text-xs font-medium hover:bg-indigo-100"
              >
                <Sparkles size={13} /> Auto-Generate Drafts
              </button>
              <button
                type="button"
                onClick={() => setDraftOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700"
              >
                <Plus size={14} /> Add Draft Slot
              </button>
            </>
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <select
          aria-label="Examination Session"
          value={examSessionId}
          onChange={(e) => setExamSessionId(e.target.value)}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white min-w-[280px]"
        >
          {(sessionsData?.items || []).map((s: any) => (
            <option key={s._id} value={s._id}>
              {s.code} — {s.name} ({s.status.replace('_', ' ')})
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium ${viewMode === 'table' ? 'bg-white text-navy shadow-sm' : 'text-gray-600'}`}
          >
            <Table size={12} /> Table
          </button>
          <button
            type="button"
            onClick={() => setViewMode('calendar')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium ${viewMode === 'calendar' ? 'bg-white text-navy shadow-sm' : 'text-gray-600'}`}
          >
            <Grid size={12} /> Calendar Grid
          </button>
        </div>
      </div>

      {viewMode === 'table' ? (
        <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
          <DataTable
            loading={isLoading}
            data={items}
            rowKey={(r: any) => r._id}
            emptyMessage="No timetable schedules in this examination session."
            columns={[
              {
                key: 'course',
                label: 'Course',
                render: (r: any) => (
                  <div>
                    <div className="font-medium text-navy">{r.courseId?.code || 'Course'}</div>
                    <div className="text-xs text-gray-500">{r.courseId?.name || '—'}</div>
                  </div>
                ),
              },
              {
                key: 'date',
                label: 'Date & Window',
                render: (r: any) => (
                  <div className="text-xs">
                    <div className="font-medium text-gray-800">{new Date(r.date).toLocaleDateString('en-IN')}</div>
                    <div className="font-mono text-gray-500">
                      {r.startTime} – {r.endTime}
                    </div>
                  </div>
                ),
              },
              {
                key: 'venue',
                label: 'Hall / Venue',
                render: (r: any) => <span className="text-xs">{r.roomId?.name || r.venue || '—'}</span>,
              },
              {
                key: 'rev',
                label: 'Rev',
                render: (r: any) => <span className="font-mono text-xs">v{r.revisionNumber ?? 1}</span>,
              },
              {
                key: 'status',
                label: 'Status',
                render: (r: any) => <Badge variant={STATUS_BADGE[r.status] || 'default'}>{r.status}</Badge>,
              },
              {
                key: 'actions',
                label: 'Workflow Actions',
                className: 'whitespace-nowrap',
                render: (r: any) => (
                  <div className="flex items-center gap-1">
                    {canApprove && r.status === 'draft' && (
                      <button
                        type="button"
                        onClick={() => approveMut.mutate(r._id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-100"
                      >
                        <CheckCircle2 size={12} /> Approve
                      </button>
                    )}
                    {canApprove && ['draft', 'approved'].includes(r.status) && (
                      <button
                        type="button"
                        onClick={() => publishMut.mutate(r._id)}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-emerald-600 text-white rounded hover:bg-emerald-700"
                      >
                        <Globe size={12} /> Publish
                      </button>
                    )}
                    {canUpdate && r.status === 'scheduled' && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviseRow(r);
                          setReviseForm({
                            date: String(r.date).slice(0, 10),
                            startTime: r.startTime,
                            endTime: r.endTime,
                            roomId: r.roomId?._id || r.roomId || '',
                            reason: '',
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-amber-300 text-amber-700 rounded hover:bg-amber-50"
                      >
                        <FileEdit size={12} /> Revise
                      </button>
                    )}
                    {canUpdate && !['cancelled', 'conducted'].includes(r.status) && (
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirmAction({
                            title: 'Cancel Exam Schedule?',
                            message: 'Cancelling releases room/invigilator/student reservation slots cleanly.',
                            confirmLabel: 'Cancel Schedule',
                            tone: 'danger',
                          });
                          if (ok.confirmed) cancelMut.mutate({ id: r._id, reason: 'Cancelled by Examination Cell' });
                        }}
                        className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                        title="Cancel"
                      >
                        <Ban size={13} />
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {Object.entries(groupedByDate).map(([dateLabel, rows]) => (
            <div key={dateLabel} className="bg-white border border-gray-200 rounded-xl p-3.5 shadow-sm space-y-2">
              <div className="font-semibold text-sm text-navy border-b border-gray-100 pb-1.5">{dateLabel}</div>
              {rows.map((r: any) => (
                <div key={r._id} className="p-2 rounded-lg bg-gray-50 border border-gray-100 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-navy">{r.courseId?.code || 'Course'}</span>
                    <Badge variant={STATUS_BADGE[r.status] || 'default'}>{r.status}</Badge>
                  </div>
                  <div className="text-gray-600 line-clamp-1">{r.courseId?.name}</div>
                  <div className="font-mono text-gray-500">
                    {r.startTime}–{r.endTime} · {r.roomId?.name || r.venue || 'TBA'}
                  </div>
                </div>
              ))}
            </div>
          ))}
          {items.length === 0 && (
            <div className="col-span-full bg-white border border-gray-200 rounded-xl p-8 text-center text-xs text-gray-500">
              No timetable slots scheduled for this session yet.
            </div>
          )}
        </div>
      )}

      {/* Add Draft Modal */}
      <Modal open={draftOpen} onClose={() => setDraftOpen(false)} title="Create Timetable Draft Slot" widthClass="max-w-2xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createDraftMut.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Course *</label>
              <select
                required
                value={draftForm.courseId}
                onChange={(e) => setDraftForm({ ...draftForm, courseId: e.target.value })}
                className={inp}
              >
                <option value="">Select course</option>
                {(coursesData?.items || []).map((c: any) => (
                  <option key={c._id} value={c._id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Semester *</label>
              <select
                required
                value={draftForm.semesterId}
                onChange={(e) => setDraftForm({ ...draftForm, semesterId: e.target.value })}
                className={inp}
              >
                <option value="">Select semester</option>
                {(semsData?.items || []).map((s: any) => (
                  <option key={s._id} value={s._id}>
                    Sem {s.number} ({s.year})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Exam Date *</label>
              <input
                type="date"
                required
                value={draftForm.date}
                onChange={(e) => setDraftForm({ ...draftForm, date: e.target.value })}
                className={inp}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Exam Hall (Optional)</label>
              <select
                value={draftForm.roomId}
                onChange={(e) => setDraftForm({ ...draftForm, roomId: e.target.value })}
                className={inp}
              >
                <option value="">Assign later</option>
                {(roomsData?.items || []).map((rm: any) => (
                  <option key={rm._id} value={rm._id}>
                    {rm.code} — {rm.name} ({rm.capacity} seats)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Start Time *</label>
              <input
                type="time"
                required
                value={draftForm.startTime}
                onChange={(e) => setDraftForm({ ...draftForm, startTime: e.target.value })}
                className={inp}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">End Time *</label>
              <input
                type="time"
                required
                value={draftForm.endTime}
                onChange={(e) => setDraftForm({ ...draftForm, endTime: e.target.value })}
                className={inp}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setDraftOpen(false)} className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={createDraftMut.isPending}
              className="px-4 py-1.5 text-xs bg-primary-600 text-white rounded-lg font-medium hover:bg-primary-700"
            >
              {createDraftMut.isPending ? 'Saving...' : 'Save Draft Slot'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Revise Published Modal */}
      <Modal
        open={Boolean(reviseRow)}
        onClose={() => setReviseRow(null)}
        title={`Revise Published Schedule — ${reviseRow?.courseId?.code || ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            reviseMut.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Date</label>
              <input
                type="date"
                value={reviseForm.date}
                onChange={(e) => setReviseForm({ ...reviseForm, date: e.target.value })}
                className={inp}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Start Time</label>
              <input
                type="time"
                value={reviseForm.startTime}
                onChange={(e) => setReviseForm({ ...reviseForm, startTime: e.target.value })}
                className={inp}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">End Time</label>
              <input
                type="time"
                value={reviseForm.endTime}
                onChange={(e) => setReviseForm({ ...reviseForm, endTime: e.target.value })}
                className={inp}
              />
            </div>
          </div>
          <div>
            <label htmlFor="revision-room" className="block text-xs font-medium text-gray-700 mb-1">Exam Hall</label>
            <select id="revision-room" value={reviseForm.roomId}
              onChange={(e) => setReviseForm({ ...reviseForm, roomId: e.target.value })} className={inp}>
              <option value="">Keep current room</option>
              {(roomsData?.items || []).map((room: any) => (
                <option key={room._id} value={room._id}>{room.code} — {room.name} ({room.capacity} seats)</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Reason for Revision *</label>
            <textarea
              required
              minLength={5}
              rows={2}
              value={reviseForm.reason}
              onChange={(e) => setReviseForm({ ...reviseForm, reason: e.target.value })}
              className={inp}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReviseRow(null)} className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={reviseMut.isPending}
              className="px-4 py-1.5 text-xs bg-amber-600 text-white rounded-lg font-medium hover:bg-amber-700"
            >
              {reviseMut.isPending ? 'Revising...' : 'Save Revision'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
