import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus, Pencil, Trash2, Eye, History, ArrowRightCircle, Archive, CalendarClock,
} from 'lucide-react';
import {
  listExamSessions,
  getExamSession,
  getExamSessionHistory,
  createExamSession,
  updateExamSession,
  transitionExamSession,
  deleteExamSession,
  listExamPolicies,
} from '../../services/exams';
import {
  listAcademicYears,
  listSemesters,
  listProgrammes,
  listDepartments,
  listRegulations,
} from '../../services/academics';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Drawer from '../../components/ui/Drawer';
import SearchInput from '../../components/ui/SearchInput';
import Pagination from '../../components/ui/Pagination';
import EntityPicker from '../../components/ui/EntityPicker';
import { useListControls } from '../../hooks/useListControls';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';
import { rangeError } from '../../lib/validation';

const EXAM_TYPES = ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'] as const;
const STATUSES = ['draft', 'registration_open', 'registration_closed', 'active', 'completed', 'archived'] as const;

const STATUS_BADGE: Record<string, string> = {
  draft: 'default',
  registration_open: 'info',
  registration_closed: 'warning',
  active: 'teal',
  completed: 'success',
  archived: 'default',
};

const NEXT_TRANSITIONS: Record<string, Array<{ target: string; label: string; tone?: 'default' | 'danger' | 'primary' }>> = {
  draft: [
    { target: 'registration_open', label: 'Open Registration', tone: 'primary' },
    { target: 'archived', label: 'Archive', tone: 'default' },
  ],
  registration_open: [
    { target: 'registration_closed', label: 'Close Registration', tone: 'primary' },
    { target: 'draft', label: 'Revert to Draft', tone: 'default' },
  ],
  registration_closed: [
    { target: 'active', label: 'Activate Exams', tone: 'primary' },
    { target: 'registration_open', label: 'Reopen Registration', tone: 'default' },
  ],
  active: [{ target: 'completed', label: 'Mark Completed', tone: 'primary' }],
  completed: [{ target: 'archived', label: 'Archive', tone: 'default' }],
  archived: [],
};

const inp = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none disabled:bg-gray-50 disabled:text-gray-600';
const lbl = 'block text-xs font-medium text-gray-700 mb-1';

interface SessionFormState {
  code: string;
  name: string;
  examType: string;
  academicYearId: string;
  semesterIds: string[];
  programmeIds: string[];
  departmentIds: string[];
  regulationId: string;
  examPolicyId: string;
  registrationOpenAt: string;
  registrationCloseAt: string;
  lateRegistrationCloseAt: string;
  examStartDate: string;
  examEndDate: string;
  notes: string;
}

const emptyForm: SessionFormState = {
  code: '',
  name: '',
  examType: 'regular',
  academicYearId: '',
  semesterIds: [],
  programmeIds: [],
  departmentIds: [],
  regulationId: '',
  examPolicyId: '',
  registrationOpenAt: '',
  registrationCloseAt: '',
  lateRegistrationCloseAt: '',
  examStartDate: '',
  examEndDate: '',
  notes: '',
};

function toDateInput(d?: string | Date | null): string {
  if (!d) return '';
  return new Date(d).toISOString().slice(0, 10);
}

function toggleId(arr: string[], id: string): string[] {
  return arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];
}

function formatShortDate(d: string | Date | null | undefined, includeYear = true): string {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

export function formatDateRange(start?: string | Date | null, end?: string | Date | null): string {
  if (!start && !end) return '—';
  if (!start || !end) return formatShortDate(start || end, true);
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';
  const sameYear = s.getFullYear() === e.getFullYear();
  const sameMonth = sameYear && s.getMonth() === e.getMonth();
  if (sameMonth) {
    return `${String(s.getDate()).padStart(2, '0')}–${formatShortDate(e, true)}`;
  }
  if (sameYear) {
    return `${formatShortDate(s, false)} – ${formatShortDate(e, true)}`;
  }
  return `${formatShortDate(s, true)} – ${formatShortDate(e, true)}`;
}

export default function ExamSessionsPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canDelete = usePermission('academics', 'delete', 'exams');

  const { page, setPage, limit, setLimit, search, setSearch } = useListControls();
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [yearFilter, setYearFilter] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [form, setForm] = useState<SessionFormState>(emptyForm);

  const [drawerSessionId, setDrawerSessionId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<'details' | 'history'>('details');

  const { data, isLoading } = useQuery({
    queryKey: ['exam-sessions', page, limit, search, statusFilter, typeFilter, yearFilter],
    queryFn: () =>
      listExamSessions({
        page,
        limit,
        search,
        status: statusFilter || undefined,
        examType: typeFilter || undefined,
        academicYearId: yearFilter || undefined,
      }),
  });

  const { data: yearsData } = useQuery({ queryKey: ['academics', 'years', 'all'], queryFn: () => listAcademicYears(1, 50) });
  const { data: semsData } = useQuery({
    queryKey: ['academics', 'semesters', 'byYear', form.academicYearId],
    queryFn: () => listSemesters(1, 50, form.academicYearId),
    enabled: Boolean(form.academicYearId),
  });
  const filteredSemesters = (semsData?.items || []).filter((sem: any) => {
    const semAyId = sem.academicYearId?._id || sem.academicYearId;
    return !semAyId || String(semAyId) === String(form.academicYearId);
  });
  const { data: progsData } = useQuery({ queryKey: ['academics', 'programmes', 'all'], queryFn: () => listProgrammes(1, 50) });
  const { data: deptsData } = useQuery({ queryKey: ['academics', 'departments', 'all'], queryFn: () => listDepartments(1, 50) });
  const { data: regsData } = useQuery({ queryKey: ['academics', 'regulations', 'all'], queryFn: () => listRegulations(1, 50) });

  const { data: sessionDetail, isLoading: detailLoading } = useQuery({
    queryKey: ['exam-session', drawerSessionId],
    queryFn: () => getExamSession(drawerSessionId!),
    enabled: !!drawerSessionId,
  });

  const { data: sessionHistory, isLoading: historyLoading } = useQuery({
    queryKey: ['exam-session-history', drawerSessionId],
    queryFn: () => getExamSessionHistory(drawerSessionId!),
    enabled: !!drawerSessionId && drawerTab === 'history',
  });

  const regDateErr = rangeError(form.registrationOpenAt, form.registrationCloseAt, {
    startLabel: 'Registration open date',
    endLabel: 'Registration close date',
  });
  const lateDateErr = form.lateRegistrationCloseAt
    ? rangeError(form.registrationCloseAt, form.lateRegistrationCloseAt, {
        startLabel: 'Registration close date',
        endLabel: 'Late registration deadline',
      })
    : null;
  const examDateErr = rangeError(form.examStartDate, form.examEndDate, {
    startLabel: 'Exam start date',
    endLabel: 'Exam end date',
  });
  const crossDateErr =
    form.registrationCloseAt && form.examEndDate && form.registrationCloseAt > form.examEndDate
      ? 'Registration cannot close after examinations end.'
      : null;

  const createMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: createExamSession,
    onSuccess: () => {
      toast.success('Examination session created');
      qc.invalidateQueries({ queryKey: ['exam-sessions'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setFormOpen(false);
    },
    onError: (err: any) => toast.error('Create failed', err?.response?.data?.error || err?.message),
  });

  const updateMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) => updateExamSession(id, payload),
    onSuccess: () => {
      toast.success('Draft session updated');
      qc.invalidateQueries({ queryKey: ['exam-sessions'] });
      qc.invalidateQueries({ queryKey: ['exam-session'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setFormOpen(false);
    },
    onError: (err: any) => toast.error('Update failed', err?.response?.data?.error || err?.message),
  });

  const transitionMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, targetStatus }: { id: string; targetStatus: string }) => transitionExamSession(id, targetStatus),
    onSuccess: (updated: any) => {
      toast.success(`Session transitioned to ${updated.status?.replace('_', ' ')}`);
      qc.invalidateQueries({ queryKey: ['exam-sessions'] });
      qc.invalidateQueries({ queryKey: ['exam-session'] });
      qc.invalidateQueries({ queryKey: ['exam-session-history'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (err: any) => toast.error('Lifecycle transition failed', err?.response?.data?.error || err?.message),
  });

  const deleteMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: deleteExamSession,
    onSuccess: () => {
      toast.success('Draft session deleted');
      qc.invalidateQueries({ queryKey: ['exam-sessions'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      if (drawerSessionId) setDrawerSessionId(null);
    },
    onError: (err: any) => toast.error('Delete refused', err?.response?.data?.error || err?.message),
  });

  function openCreate() {
    setEditingRow(null);
    setForm(emptyForm);
    setFormOpen(true);
  }

  function openEdit(row: any) {
    setEditingRow(row);
    setForm({
      code: row.code || '',
      name: row.name || '',
      examType: row.examType || 'regular',
      academicYearId: row.academicYearId?._id || row.academicYearId || '',
      semesterIds: (row.semesterIds || []).map((s: any) => s._id || s),
      programmeIds: (row.programmeIds || []).map((p: any) => p._id || p),
      departmentIds: (row.departmentIds || []).map((d: any) => d._id || d),
      regulationId: row.regulationId?._id || row.regulationId || '',
      examPolicyId: row.examPolicyId?._id || row.examPolicyId || '',
      registrationOpenAt: toDateInput(row.registrationOpenAt),
      registrationCloseAt: toDateInput(row.registrationCloseAt),
      lateRegistrationCloseAt: toDateInput(row.lateRegistrationCloseAt),
      examStartDate: toDateInput(row.examStartDate),
      examEndDate: toDateInput(row.examEndDate),
      notes: row.notes || '',
    });
    setFormOpen(true);
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (regDateErr || lateDateErr || examDateErr || crossDateErr) return;
    const payload: Record<string, unknown> = {
      code: form.code.trim().toUpperCase(),
      name: form.name.trim(),
      examType: form.examType,
      academicYearId: form.academicYearId,
      semesterIds: form.semesterIds,
      programmeIds: form.programmeIds,
      departmentIds: form.departmentIds,
      ...(form.regulationId ? { regulationId: form.regulationId } : {}),
      ...(form.examPolicyId ? { examPolicyId: form.examPolicyId } : {}),
      registrationOpenAt: form.registrationOpenAt,
      registrationCloseAt: form.registrationCloseAt,
      ...(form.lateRegistrationCloseAt ? { lateRegistrationCloseAt: form.lateRegistrationCloseAt } : {}),
      examStartDate: form.examStartDate,
      examEndDate: form.examEndDate,
      ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
    };
    if (editingRow) {
      updateMut.mutate({ id: editingRow._id, payload });
    } else {
      createMut.mutate(payload);
    }
  }

  async function handleTransition(row: any, targetStatus: string, label: string) {
    const res = await confirmAction({
      title: `${label}?`,
      message: `Transition session ${row.code} (${row.name}) from "${row.status}" to "${targetStatus}". This action is recorded in the audit trail.`,
      confirmLabel: label,
      tone: targetStatus === 'archived' ? 'danger' : 'primary',
    });
    if (res.confirmed) {
      transitionMut.mutate({ id: row._id, targetStatus });
    }
  }

  async function handleDelete(row: any) {
    const res = await confirmAction({
      title: 'Delete Draft Session?',
      message: `Permanently delete ${row.code} (${row.name})? Sessions with dependent records cannot be deleted.`,
      confirmLabel: 'Delete',
      tone: 'danger',
    });
    if (res.confirmed) deleteMut.mutate(row._id);
  }

  const columns = [
    {
      key: 'name',
      label: 'Session',
      className: 'min-w-[260px] max-w-[360px]',
      render: (r: any) => (
        <div className="min-w-0">
          <div className="font-medium text-navy leading-snug">{r.name}</div>
          <div className="text-[11px] font-mono text-gray-500 mt-0.5">{r.code}</div>
        </div>
      ),
    },
    {
      key: 'examType',
      label: 'Exam Type',
      className: 'whitespace-nowrap',
      render: (r: any) => <Badge variant="info"><span className="capitalize">{r.examType}</span></Badge>,
    },
    {
      key: 'academicYear',
      label: 'Year · Semester',
      className: 'whitespace-nowrap',
      render: (r: any) => (
        <div className="text-xs">
          <div className="font-medium text-gray-800">{r.academicYearId?.code || '—'}</div>
          <div className="text-gray-500">
            {(r.semesterIds || []).map((s: any) => `Sem ${s.number}`).join(', ') || 'All semesters'}
          </div>
        </div>
      ),
    },
    {
      key: 'regulation',
      label: 'Regulation / Policy',
      className: 'min-w-[150px]',
      render: (r: any) => (
        <div className="text-xs">
          <div className="font-medium text-gray-800">{r.regulationId?.code || 'All Regs'}</div>
          <div className="text-gray-500 truncate max-w-[190px]" title={r.examPolicyId ? `${r.examPolicyId.code}${r.examPolicyVersion ? ` v${r.examPolicyVersion}` : ''}` : 'No policy'}>
            {r.examPolicyId ? `${r.examPolicyId.code}${r.examPolicyVersion ? ` v${r.examPolicyVersion}` : ''}` : 'No policy'}
          </div>
        </div>
      ),
    },
    {
      key: 'registrationOpenAt',
      label: 'Registration Window',
      className: 'whitespace-nowrap',
      render: (r: any) => (
        <span className="text-xs text-gray-600 tabular-nums">
          {formatDateRange(r.registrationOpenAt, r.registrationCloseAt)}
        </span>
      ),
    },
    {
      key: 'examStartDate',
      label: 'Exam Period',
      className: 'whitespace-nowrap',
      render: (r: any) => (
        <span className="text-xs text-gray-600 tabular-nums">
          {formatDateRange(r.examStartDate, r.examEndDate)}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      className: 'whitespace-nowrap',
      render: (r: any) => <Badge variant={STATUS_BADGE[r.status]}>{r.status.replace('_', ' ')}</Badge>,
    },
    {
      key: 'registrationCount',
      label: 'Reg.',
      className: 'whitespace-nowrap text-right',
      render: (r: any) => <span className="font-mono text-xs text-navy font-medium">{r.registrationCount ?? 0}</span>,
    },
    {
      key: 'actions',
      label: '',
      sortable: false,
      className: 'whitespace-nowrap',
      render: (r: any) => (
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => { setDrawerSessionId(r._id); setDrawerTab('details'); }}
            className="p-1.5 rounded hover:bg-gray-100 text-gray-600"
            title="View details & lifecycle"
          >
            <Eye size={15} />
          </button>
          {canUpdate && r.status === 'draft' && (
            <button
              type="button"
              onClick={() => openEdit(r)}
              className="p-1.5 rounded hover:bg-amber-50 text-amber-600"
              title="Edit draft session"
            >
              <Pencil size={15} />
            </button>
          )}
          {canDelete && r.status === 'draft' && (
            <button
              type="button"
              onClick={() => handleDelete(r)}
              className="p-1.5 rounded hover:bg-red-50 text-red-600"
              title="Delete draft session"
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <CalendarClock size={22} className="text-indigo-500" /> Examination Sessions
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Create, configure, transition, and archive examination cycles linked to versioned examination policies.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-700 shadow-sm"
          >
            <Plus size={16} /> Create Session
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 bg-white p-3.5 rounded-xl border border-gray-200 shadow-sm">
        <SearchInput value={search} onChange={setSearch} placeholder="Search code or session name…" className="w-64" />
        <select aria-label="Filter by status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white">
          <option value="">All Statuses</option>
          {STATUSES.map((st) => <option key={st} value={st}>{st.replace('_', ' ')}</option>)}
        </select>
        <select aria-label="Filter by exam type" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white">
          <option value="">All Exam Types</option>
          {EXAM_TYPES.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
        </select>
        <select aria-label="Filter by academic year" value={yearFilter} onChange={(e) => { setYearFilter(e.target.value); setPage(1); }} className="border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white">
          <option value="">All Academic Years</option>
          {(yearsData?.items || []).map((y: any) => <option key={y._id} value={y._id}>{y.label || y.code}</option>)}
        </select>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={data?.items || []}
        loading={isLoading}
        rowKey={(r: any) => r._id}
        onRowClick={(r: any) => { setDrawerSessionId(r._id); setDrawerTab('details'); }}
        emptyMessage="No examination sessions found. Create one to start planning."
      />
      <Pagination
        page={page}
        pages={data?.pages || 1}
        total={data?.total}
        limit={limit}
        onPageChange={setPage}
        onLimitChange={setLimit}
      />

      {/* Create / Edit Draft Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingRow ? `Edit Draft Session — ${editingRow.code}` : 'Create Examination Session'}
        widthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Session Code *</label>
              <input
                type="text"
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="e.g. EX-2026S1-REG"
                className={inp}
              />
            </div>
            <div className="md:col-span-2">
              <label className={lbl}>Session Name *</label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="e.g. AY 2026-27 Sem 1 Regular End Examinations"
                className={inp}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Examination Type *</label>
              <select
                value={form.examType}
                onChange={(e) => setForm({ ...form, examType: e.target.value, examPolicyId: '' })}
                className={inp}
              >
                {EXAM_TYPES.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Academic Year *</label>
              <select required value={form.academicYearId} onChange={(e) => setForm({ ...form, academicYearId: e.target.value, semesterIds: [] })} className={inp}>
                <option value="">Select Academic Year…</option>
                {(yearsData?.items || []).map((y: any) => <option key={y._id} value={y._id}>{y.label || y.code}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Regulation</label>
              <select
                value={form.regulationId}
                onChange={(e) => setForm({ ...form, regulationId: e.target.value, examPolicyId: '' })}
                className={inp}
              >
                <option value="">All / Optional Regulation</option>
                {(regsData?.items || []).map((r: any) => <option key={r._id} value={r._id}>{r.code} — {r.name}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className={lbl}>Examination Policy (optional on draft, filtered to compatible policies)</label>
            <EntityPicker
              queryKey={[
                'exam-policy-picker',
                form.examType,
                form.regulationId,
                form.programmeIds.join(','),
                form.departmentIds.join(','),
              ]}
              fetcher={(s) =>
                listExamPolicies({
                  page: 1,
                  limit: 25,
                  search: s,
                  excludeRetired: true,
                  compatibleExamType: form.examType,
                  compatibleRegulationId: form.regulationId || undefined,
                  compatibleProgrammeIds: form.programmeIds.length ? form.programmeIds.join(',') : undefined,
                  compatibleDepartmentIds: form.departmentIds.length ? form.departmentIds.join(',') : undefined,
                })
              }
              value={form.examPolicyId}
              onChange={(id) => setForm({ ...form, examPolicyId: id })}
              getId={(p: any) => p._id}
              getLabel={(p: any) => `${p.code} — ${p.name}`}
              getHint={(p: any) => `${p.examType} · ${p.regulationId?.code || 'All Regs'} · ${p.programmeId?.code || 'All Progs'} · v${p.latestVersion}`}
              fallbackLabel={editingRow?.examPolicyId?.name || editingRow?.examPolicyId?.code}
              placeholder="Search compatible Examination Policy…"
            />
            <p className="text-[11px] text-gray-500 mt-1">
              Filtered by exam type (<span className="capitalize">{form.examType}</span>), selected regulation, programmes, and departments.
            </p>
          </div>

          {/* Semesters, Programmes, Departments multi-select checkboxes */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="border rounded-lg p-3">
              <div className={lbl}>Applicable Semesters</div>
              <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                {!form.academicYearId ? (
                  <span className="text-gray-400">Select an Academic Year first</span>
                ) : filteredSemesters.length === 0 ? (
                  <span className="text-gray-400">No semesters found for selected year</span>
                ) : (
                  filteredSemesters.map((sem: any) => (
                    <label key={sem._id} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.semesterIds.includes(sem._id)}
                        onChange={() => setForm({ ...form, semesterIds: toggleId(form.semesterIds, sem._id) })}
                      />
                      <span>Sem {sem.number} ({sem.year})</span>
                    </label>
                  ))
                )}
              </div>
            </div>
            <div className="border rounded-lg p-3">
              <div className={lbl}>Programmes (empty = All)</div>
              <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                {(progsData?.items || []).map((p: any) => (
                  <label key={p._id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.programmeIds.includes(p._id)}
                      onChange={() => setForm({ ...form, programmeIds: toggleId(form.programmeIds, p._id), examPolicyId: '' })}
                    />
                    <span>{p.code} — {p.name}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="border rounded-lg p-3">
              <div className={lbl}>Departments (empty = College-wide)</div>
              <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                {(deptsData?.items || []).map((d: any) => (
                  <label key={d._id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.departmentIds.includes(d._id)}
                      onChange={() => setForm({ ...form, departmentIds: toggleId(form.departmentIds, d._id), examPolicyId: '' })}
                    />
                    <span>{d.code} — {d.name}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Windows */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Registration Opens *</label>
              <input type="date" required value={form.registrationOpenAt} onChange={(e) => setForm({ ...form, registrationOpenAt: e.target.value })} className={inp} />
            </div>
            <div>
              <label className={lbl}>Registration Closes *</label>
              <input type="date" required value={form.registrationCloseAt} onChange={(e) => setForm({ ...form, registrationCloseAt: e.target.value })} className={inp} />
            </div>
            <div>
              <label className={lbl}>Late Registration Deadline</label>
              <input type="date" value={form.lateRegistrationCloseAt} onChange={(e) => setForm({ ...form, lateRegistrationCloseAt: e.target.value })} className={inp} />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Examination Start Date *</label>
              <input type="date" required value={form.examStartDate} onChange={(e) => setForm({ ...form, examStartDate: e.target.value })} className={inp} />
            </div>
            <div>
              <label className={lbl}>Examination End Date *</label>
              <input type="date" required value={form.examEndDate} onChange={(e) => setForm({ ...form, examEndDate: e.target.value })} className={inp} />
            </div>
          </div>

          {(regDateErr || lateDateErr || examDateErr || crossDateErr) && (
            <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {regDateErr || lateDateErr || examDateErr || crossDateErr}
            </div>
          )}

          <div>
            <label className={lbl}>Notes</label>
            <textarea rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={inp} placeholder="Optional planning notes or instructions…" />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t">
            <button type="button" onClick={() => setFormOpen(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
            <button
              type="submit"
              disabled={createMut.isPending || updateMut.isPending || Boolean(regDateErr || lateDateErr || examDateErr || crossDateErr)}
              className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
            >
              {createMut.isPending || updateMut.isPending ? 'Saving…' : editingRow ? 'Save Changes' : 'Create Session'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Session View + Lifecycle + Audit Drawer */}
      <Drawer
        open={!!drawerSessionId}
        onClose={() => setDrawerSessionId(null)}
        title={sessionDetail ? `${sessionDetail.code} — ${sessionDetail.name}` : 'Examination Session'}
        description={sessionDetail ? `Status: ${sessionDetail.status?.replace('_', ' ')}` : undefined}
        widthClass="max-w-2xl"
      >
        {detailLoading || !sessionDetail ? (
          <div className="text-sm text-gray-500">Loading session details…</div>
        ) : (
          <div className="space-y-5">
            {/* Tabs */}
            <div className="flex border-b gap-4">
              <button
                type="button"
                onClick={() => setDrawerTab('details')}
                className={`pb-2 text-sm font-medium border-b-2 ${drawerTab === 'details' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500'}`}
              >
                Session Details & Lifecycle
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('history')}
                className={`pb-2 text-sm font-medium border-b-2 inline-flex items-center gap-1.5 ${drawerTab === 'history' ? 'border-primary-600 text-primary-600' : 'border-transparent text-gray-500'}`}
              >
                <History size={14} /> Audit History
              </button>
            </div>

            {drawerTab === 'details' ? (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3 text-xs bg-gray-50 p-3.5 rounded-lg border">
                  <div><span className="text-gray-500">Type:</span> <strong className="capitalize">{sessionDetail.examType}</strong></div>
                  <div><span className="text-gray-500">Status:</span> <Badge variant={STATUS_BADGE[sessionDetail.status]}>{sessionDetail.status.replace('_', ' ')}</Badge></div>
                  <div><span className="text-gray-500">Academic Year:</span> <strong>{sessionDetail.academicYearId?.label || '—'}</strong></div>
                  <div><span className="text-gray-500">Regulation:</span> <strong>{sessionDetail.regulationId?.code || 'All'}</strong></div>
                  <div><span className="text-gray-500">Policy Assigned:</span> <strong>{sessionDetail.examPolicyId ? `${sessionDetail.examPolicyId.code} (v${sessionDetail.examPolicyVersion ?? '?'})` : 'None'}</strong></div>
                  <div><span className="text-gray-500">Legacy Backfill:</span> <strong>{sessionDetail.isLegacyBackfill ? 'Yes' : 'No'}</strong></div>
                </div>

                {/* Live linked counts */}
                <div>
                  <h4 className="text-xs font-semibold uppercase text-gray-500 mb-2">Linked Records</h4>
                  <div className="grid grid-cols-4 gap-2 text-center">
                    {[
                      { k: 'Registrations', v: sessionDetail.counts?.registrationCount ?? 0 },
                      { k: 'Schedules', v: sessionDetail.counts?.scheduleCount ?? 0 },
                      { k: 'Hall Tickets', v: sessionDetail.counts?.hallTicketCount ?? 0 },
                      { k: 'Results', v: sessionDetail.counts?.resultCount ?? 0 },
                    ].map((c) => (
                      <div key={c.k} className="border rounded-lg p-2.5 bg-white">
                        <div className="text-lg font-bold text-navy">{c.v}</div>
                        <div className="text-[11px] text-gray-500">{c.k}</div>
                      </div>
                    ))}
                  </div>
                </div>

                {sessionDetail.notes && (
                  <div className="text-xs text-gray-700 bg-gray-50 border rounded-lg p-3">
                    <span className="font-semibold">Notes:</span> {sessionDetail.notes}
                  </div>
                )}

                {/* Controlled lifecycle actions */}
                {canUpdate && (NEXT_TRANSITIONS[sessionDetail.status] || []).length > 0 && (
                  <div className="border-t pt-4">
                    <h4 className="text-xs font-semibold uppercase text-gray-500 mb-2">Lifecycle Transitions</h4>
                    <div className="flex flex-wrap gap-2">
                      {(NEXT_TRANSITIONS[sessionDetail.status] || []).map((t) => (
                        <button
                          key={t.target}
                          type="button"
                          disabled={transitionMut.isPending}
                          onClick={() => handleTransition(sessionDetail, t.target, t.label)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                            t.tone === 'primary'
                              ? 'bg-primary-600 text-white hover:bg-primary-700'
                              : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                          }`}
                        >
                          {t.target === 'archived' ? <Archive size={13} /> : <ArrowRightCircle size={13} />}
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {canUpdate && sessionDetail.status === 'draft' && (
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => { setDrawerSessionId(null); openEdit(sessionDetail); }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-amber-300 bg-amber-50 text-amber-800 rounded-lg text-xs font-medium"
                    >
                      <Pencil size={13} /> Edit Draft Fields
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                {historyLoading ? (
                  <div className="text-xs text-gray-500">Loading audit history…</div>
                ) : (sessionHistory?.items || []).length === 0 ? (
                  <div className="text-xs text-gray-500">No audit records recorded yet.</div>
                ) : (
                  (sessionHistory?.items || []).map((log: any) => (
                    <div key={log._id} className="border rounded-lg p-3 text-xs bg-white">
                      <div className="flex items-center justify-between">
                        <Badge variant="info">{log.action}</Badge>
                        <span className="text-gray-400">{new Date(log.timestamp).toLocaleString('en-IN')}</span>
                      </div>
                      <div className="mt-1 text-gray-700">By <strong>{log.performedBy}</strong></div>
                      {(log.changes || []).length > 0 && (
                        <div className="mt-1.5 text-[11px] text-gray-500 space-y-0.5">
                          {log.changes.map((c: any, idx: number) => (
                            <div key={idx}>{c.displayName || c.field}: {String(c.oldValue ?? '—')} → {String(c.newValue ?? '—')}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
