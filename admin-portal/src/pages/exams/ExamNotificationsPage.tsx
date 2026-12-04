import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Bell, Plus, CheckCircle2, Send, Edit2, FileText } from 'lucide-react';
import {
  listExamSessions,
  listExamNotifications,
  createExamNotificationDraft,
  updateExamNotificationDraft,
  approveExamNotification,
  publishExamNotificationToJuvi,
} from '../../services/exams';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import { usePermission } from '../../hooks/usePermission';
import { toast } from '../../stores/toastStore';

const CATEGORIES = [
  'announcement',
  'registration_open',
  'registration_close',
  'late_registration',
  'fee_instructions',
  'timetable_release',
  'timetable_revision',
  'general',
] as const;

const STATUS_BADGE: Record<string, string> = {
  draft: 'warning',
  approved: 'info',
  published: 'success',
  archived: 'default',
};

const PRIORITY_BADGE: Record<string, string> = {
  routine: 'default',
  important: 'warning',
  urgent: 'danger',
};

const inp =
  'w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamNotificationsPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [sessionFilter, setSessionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState({
    examSessionId: '',
    title: '',
    body: '',
    category: 'registration_open' as (typeof CATEGORIES)[number],
    priority: 'routine' as 'routine' | 'important' | 'urgent',
    urgentReason: '',
  });

  const { data: sessionsData } = useQuery({
    queryKey: ['exam-sessions', 'dropdown'],
    queryFn: () => listExamSessions({ page: 1, limit: 50 }),
  });

  const { data, isLoading } = useQuery({
    queryKey: ['exam-notifications', sessionFilter, statusFilter, page],
    queryFn: () =>
      listExamNotifications({
        examSessionId: sessionFilter || undefined,
        status: statusFilter || undefined,
        page,
        limit: 20,
      }),
  });

  const saveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      editing
        ? updateExamNotificationDraft(editing._id, {
            title: form.title,
            body: form.body,
            category: form.category,
            priority: form.priority,
            ...(form.priority === 'urgent' ? { urgentReason: form.urgentReason } : {}),
          })
        : createExamNotificationDraft({
            examSessionId: form.examSessionId,
            title: form.title,
            body: form.body,
            category: form.category,
            priority: form.priority,
            ...(form.priority === 'urgent' ? { urgentReason: form.urgentReason } : {}),
            targetCriteria: { programmeIds: [], departmentIds: [], semesterIds: [] },
            attachments: [],
          }),
    onSuccess: () => {
      toast.success(editing ? 'Notification draft updated' : 'Notification draft created');
      setModalOpen(false);
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['exam-notifications'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to save notification'),
  });

  const approveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => approveExamNotification(id, 'Approved from Examination Portal'),
    onSuccess: () => {
      toast.success('Notification approved for Juvi publication');
      qc.invalidateQueries({ queryKey: ['exam-notifications'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to approve notification'),
  });

  const publishMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => publishExamNotificationToJuvi(id),
    onSuccess: (res: any) => {
      toast.success(
        res?.noticeId
          ? `Published to Juvi Notice Board (Notice #${String(res.noticeId).slice(-6)})`
          : 'Notification marked published',
      );
      qc.invalidateQueries({ queryKey: ['exam-notifications'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to publish to Juvi'),
  });

  function openNew() {
    const defaultSession = sessionFilter || sessionsData?.items?.[0]?._id || '';
    setEditing(null);
    setForm({
      examSessionId: defaultSession,
      title: '',
      body: '',
      category: 'registration_open',
      priority: 'routine',
      urgentReason: '',
    });
    setModalOpen(true);
  }

  function openEdit(row: any) {
    setEditing(row);
    setForm({
      examSessionId: String(row.examSessionId?._id || row.examSessionId || ''),
      title: row.title || '',
      body: row.body || '',
      category: row.category || 'general',
      priority: row.priority || 'routine',
      urgentReason: row.urgentReason || '',
    });
    setModalOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <Bell size={22} className="text-indigo-600" /> Examination Notifications
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Draft, approve, and dispatch idempotent examination circulars directly to Juvi mobile &amp; web notices.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700"
          >
            <Plus size={14} /> New Notification Draft
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 flex flex-wrap gap-3 items-center shadow-sm">
        <select
          aria-label="Filter by Session"
          value={sessionFilter}
          onChange={(e) => {
            setSessionFilter(e.target.value);
            setPage(1);
          }}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Examination Sessions</option>
          {(sessionsData?.items || []).map((s: any) => (
            <option key={s._id} value={s._id}>
              {s.code} — {s.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by Status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white"
        >
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="approved">Approved</option>
          <option value="published">Published</option>
        </select>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <DataTable
          loading={isLoading}
          data={data?.items || []}
          rowKey={(r: any) => r._id}
          emptyMessage="No examination notifications found for the current filter."
          columns={[
            {
              key: 'title',
              label: 'Notification',
              className: 'min-w-[260px]',
              render: (r: any) => (
                <div>
                  <div className="font-medium text-navy">{r.title}</div>
                  <div className="text-xs text-gray-500 line-clamp-1 mt-0.5">{r.body}</div>
                  {r.noticeId && (
                    <div className="text-[11px] text-emerald-700 flex items-center gap-1 mt-1">
                      <FileText size={11} /> Bridged to Juvi Notice #{String(r.noticeId?._id || r.noticeId).slice(-6)} · rev{' '}
                      {r.currentRevision ?? 1}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'session',
              label: 'Session',
              render: (r: any) => (
                <span className="font-mono text-xs text-gray-700">{r.examSessionId?.code || '—'}</span>
              ),
            },
            {
              key: 'category',
              label: 'Category',
              render: (r: any) => <Badge variant="info">{String(r.category || '').replace('_', ' ')}</Badge>,
            },
            {
              key: 'priority',
              label: 'Priority',
              render: (r: any) => <Badge variant={PRIORITY_BADGE[r.priority] || 'default'}>{r.priority}</Badge>,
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
              render: (r: any) => (
                <div className="flex items-center gap-1.5">
                  {canUpdate && r.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => openEdit(r)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50"
                    >
                      <Edit2 size={12} /> Edit
                    </button>
                  )}
                  {canApprove && r.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => approveMut.mutate(r._id)}
                      disabled={approveMut.isPending}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-indigo-50 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-100"
                    >
                      <CheckCircle2 size={12} /> Approve
                    </button>
                  )}
                  {(canUpdate || canApprove) && r.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => publishMut.mutate(r._id)}
                      disabled={publishMut.isPending}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-emerald-600 text-white rounded hover:bg-emerald-700"
                    >
                      <Send size={12} /> Publish to Juvi
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
        {data && (
          <div className="mt-3">
            <Pagination page={page} pages={data.pages || 1} total={data.total || 0} onPageChange={setPage} />
          </div>
        )}
      </div>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit Notification Draft' : 'New Examination Notification'}
        widthClass="max-w-2xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMut.mutate();
          }}
          className="space-y-3"
        >
          {!editing && (
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Examination Session *</label>
              <select
                required
                value={form.examSessionId}
                onChange={(e) => setForm({ ...form, examSessionId: e.target.value })}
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
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Category *</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as any })}
                className={inp}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Priority</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as any })}
                className={inp}
              >
                <option value="routine">Routine</option>
                <option value="important">Important</option>
                <option value="urgent">Urgent (Approver Only)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Title *</label>
            <input
              required
              maxLength={120}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g. AY2026-27 Regular Exam Timetable Released"
              className={inp}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Body *</label>
            <textarea
              required
              rows={4}
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
              placeholder="Detailed examination branch circular text..."
              className={inp}
            />
          </div>

          {form.priority === 'urgent' && (
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Urgent Reason (min 10 chars) *</label>
              <input
                required
                minLength={10}
                value={form.urgentReason}
                onChange={(e) => setForm({ ...form, urgentReason: e.target.value })}
                className={inp}
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-3.5 py-1.5 border border-gray-300 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saveMut.isPending}
              className="px-4 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
            >
              {saveMut.isPending ? 'Saving...' : 'Save Draft'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
