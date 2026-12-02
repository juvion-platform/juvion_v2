import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, CalendarClock, MapPin, ClipboardCheck, CheckCircle2 } from 'lucide-react';
import {
  listMyFacultyDuties,
  getScheduleAttendanceRoster,
  saveExamAttendanceDraft,
  finalizeExamAttendance,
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
    </div>
  );
}
