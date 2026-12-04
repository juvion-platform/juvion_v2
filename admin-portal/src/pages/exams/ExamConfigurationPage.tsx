import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DoorOpen, UserCheck, Trophy, Building2, FileSpreadsheet, Stamp, Globe,
  Plus, Pencil, Trash2, Hash, Award, ArrowLeft, Lock,
} from 'lucide-react';
import * as svc from '../../services/exam-config';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import Pagination from '../../components/ui/Pagination';
import SearchInput from '../../components/ui/SearchInput';
import { confirmAction } from '../../stores/confirmStore';
import { useListControls } from '../../hooks/useListControls';
import { usePermission } from '../../hooks/usePermission';
import { toast } from '../../stores/toastStore';
import {
  ExamRoomForm,
  EvaluatorForm,
  GradeTemplateForm,
  CentreTemplateForm,
  QuestionPaperSchemaForm,
  SignatureVersionsForm,
  MoocSubjectForm,
} from './ExamConfigForms';

interface EntityDescriptor {
  slug: string;
  label: string;
  singularLabel: string;
  description: string;
  icon: any;
  iconColor: string;
  cardinality: 'paged' | 'all';
  list: (p?: number, l?: number, search?: string) => Promise<any>;
  create: (data: any) => Promise<any>;
  update: (id: string, data: any) => Promise<any>;
  delete: (id: string) => Promise<any>;
  columns: { key: string; label: string; render: (r: any) => React.ReactNode }[];
  FormComponent: React.ComponentType<{
    initial: any | null;
    saving: boolean;
    onCancel: () => void;
    onSubmit: (payload: Record<string, unknown>) => void;
  }>;
}

const ENTITIES: Record<string, EntityDescriptor> = {
  rooms: {
    slug: 'rooms',
    label: 'Exam Rooms',
    singularLabel: 'Exam Room',
    description: 'Physical rooms used by exam scheduling. Define capacity and seating grid layout.',
    icon: DoorOpen,
    iconColor: 'bg-blue-50 text-blue-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listExamRooms(p, l, undefined, q),
    create: svc.createExamRoom,
    update: svc.updateExamRoom,
    delete: svc.deleteExamRoom,
    FormComponent: ExamRoomForm,
    columns: [
      { key: 'code', label: 'Code', render: (r) => <span className="font-mono text-xs bg-gray-100 px-1.5 py-0.5 rounded">{r.code}</span> },
      { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
      { key: 'building', label: 'Building', render: (r) => r.building || '—' },
      { key: 'capacity', label: 'Capacity / Grid', render: (r) => r.layout?.rows ? `${r.capacity} (${r.layout.rows}×${r.layout.cols})` : r.capacity },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'default'}>{r.status}</Badge> },
    ],
  },
  evaluators: {
    slug: 'evaluators',
    label: 'Evaluators',
    singularLabel: 'Evaluator',
    description: 'Internal, external, and cross-college paper evaluators linked cleanly to existing faculty.',
    icon: UserCheck,
    iconColor: 'bg-purple-50 text-purple-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listEvaluators(p, l, undefined, undefined, q),
    create: svc.createEvaluator,
    update: svc.updateEvaluator,
    delete: svc.deleteEvaluator,
    FormComponent: EvaluatorForm,
    columns: [
      { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
      { key: 'kind', label: 'Kind', render: (r) => <Badge variant={r.kind === 'internal' ? 'info' : 'default'}>{r.kind?.replace('_', ' ')}</Badge> },
      { key: 'subjectsApproved', label: 'Subjects', render: (r) => (r.subjectsApproved || []).slice(0, 3).join(', ') || 'All' },
      { key: 'honorariumPerScript', label: 'Honorarium', render: (r) => r.honorariumPerScript !== undefined ? `₹${r.honorariumPerScript}` : '—' },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'default'}>{r.status}</Badge> },
    ],
  },
  'grade-templates': {
    slug: 'grade-templates',
    label: 'Grade Templates',
    singularLabel: 'Grade Template',
    description: 'Grading schemes (absolute/relative × percentage/marks) with validated grade bands.',
    icon: Trophy,
    iconColor: 'bg-amber-50 text-amber-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listGradeTemplates(p, l, q),
    create: svc.createGradeTemplate,
    update: svc.updateGradeTemplate,
    delete: svc.deleteGradeTemplate,
    FormComponent: GradeTemplateForm,
    columns: [
      {
        key: 'name',
        label: 'Name',
        render: (r) => (
          <span className="font-medium inline-flex items-center gap-1.5">
            {r.name}
            {r.isLockedByPolicy && (
              <span title="Referenced by published ExamPolicy"><Lock size={12} className="text-amber-600" /></span>
            )}
          </span>
        ),
      },
      { key: 'scheme', label: 'Scheme', render: (r) => <span className="capitalize">{r.scheme}</span> },
      { key: 'basis', label: 'Basis', render: (r) => <span className="capitalize">{r.basis}</span> },
      { key: 'bands', label: 'Bands', render: (r) => `${(r.bands || []).length} bands` },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'default'}>{r.status}</Badge> },
    ],
  },
  'centre-templates': {
    slug: 'centre-templates',
    label: 'Exam Centre Templates',
    singularLabel: 'Exam Centre Template',
    description: 'Reusable room bundles and invigilator counts for recurring exam cycles.',
    icon: Building2,
    iconColor: 'bg-teal-50 text-teal-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listExamCentreTemplates(p, l, q),
    create: svc.createExamCentreTemplate,
    update: svc.updateExamCentreTemplate,
    delete: svc.deleteExamCentreTemplate,
    FormComponent: CentreTemplateForm,
    columns: [
      { key: 'code', label: 'Code', render: (r) => <span className="font-mono text-xs bg-gray-100 px-1.5 py-0.5 rounded">{r.code}</span> },
      { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
      { key: 'rooms', label: 'Rooms', render: (r) => `${(r.rooms || []).length} rooms` },
      { key: 'duration', label: 'Duration', render: (r) => r.defaultDurationMinutes ? `${r.defaultDurationMinutes} min` : '—' },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'active' ? 'success' : 'default'}>{r.status}</Badge> },
    ],
  },
  'question-papers': {
    slug: 'question-papers',
    label: 'Question Paper Schemas',
    singularLabel: 'Question Paper Schema',
    description: 'Structured paper blueprints (sections × questions × marks). Confidential paper uploads, scrutiny, and release are managed in Question Papers.',
    icon: FileSpreadsheet,
    iconColor: 'bg-rose-50 text-rose-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listQuestionPapers(p, l, undefined, q),
    create: svc.createQuestionPaper,
    update: svc.updateQuestionPaper,
    delete: svc.deleteQuestionPaper,
    FormComponent: QuestionPaperSchemaForm,
    columns: [
      { key: 'name', label: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
      { key: 'examType', label: 'Exam Type', render: (r) => <span className="capitalize">{r.examType}</span> },
      { key: 'sections', label: 'Sections', render: (r) => `${(r.sections || []).length} sections` },
      { key: 'totalMarks', label: 'Marks', render: (r) => r.totalMarks },
      { key: 'duration', label: 'Duration', render: (r) => `${r.durationMinutes} min` },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'approved' ? 'success' : r.status === 'draft' ? 'warning' : 'default'}>{r.status}</Badge> },
    ],
  },
  signatures: {
    slug: 'signatures',
    label: 'Signature Versions',
    singularLabel: 'Signature Version',
    description: 'Authorized signatory version metadata and validity windows (storage upload unlocks in Phase 7).',
    icon: Stamp,
    iconColor: 'bg-indigo-50 text-indigo-600',
    cardinality: 'all',
    list: (_p, _l, q) => svc.listSignatureTypes(q),
    create: svc.createSignatureType,
    update: svc.updateSignatureType,
    delete: svc.deleteSignatureType,
    FormComponent: SignatureVersionsForm,
    columns: [
      { key: 'role', label: 'Role Key', render: (r) => <span className="font-mono text-xs bg-gray-100 px-1.5 py-0.5 rounded">{r.role}</span> },
      { key: 'label', label: 'Label', render: (r) => <span className="font-medium">{r.label}</span> },
      { key: 'versions', label: 'Versions', render: (r) => `${(r.versions || []).length} versions` },
      {
        key: 'current',
        label: 'Active Signatory',
        render: (r) => {
          const active = (r.versions || []).find((v: any) => v.status === 'active');
          return active ? active.holderName : <span className="text-gray-400">—</span>;
        },
      },
    ],
  },
  'mooc-subjects': {
    slug: 'mooc-subjects',
    label: 'MOOC Subjects',
    singularLabel: 'MOOC Subject',
    description: 'UGC-permitted online courses for credit transfer (NPTEL, SWAYAM, Coursera, etc.).',
    icon: Globe,
    iconColor: 'bg-emerald-50 text-emerald-600',
    cardinality: 'paged',
    list: (p, l, q) => svc.listMoocSubjects(p, l, undefined, q),
    create: svc.createMoocSubject,
    update: svc.updateMoocSubject,
    delete: svc.deleteMoocSubject,
    FormComponent: MoocSubjectForm,
    columns: [
      { key: 'code', label: 'Code', render: (r) => <span className="font-mono text-xs bg-gray-100 px-1.5 py-0.5 rounded">{r.code}</span> },
      { key: 'title', label: 'Title', render: (r) => <span className="font-medium">{r.title}</span> },
      { key: 'provider', label: 'Provider', render: (r) => r.provider },
      { key: 'credits', label: 'Credits', render: (r) => r.credits },
      { key: 'status', label: 'Status', render: (r) => <Badge variant={r.status === 'active' ? 'success' : r.status === 'pending_approval' ? 'warning' : 'default'}>{(r.status || '').replace('_', ' ')}</Badge> },
    ],
  },
};

function EntityCRUDPage({ entity }: { entity: EntityDescriptor }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canDelete = usePermission('academics', 'delete', 'exams');

  const { page, setPage, limit, setLimit, search, setSearch } = useListControls();
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['exam-config', entity.slug, page, limit, search],
    queryFn: () => entity.list(page, limit, search),
  });

  const createMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (payload: Record<string, unknown>) => entity.create(payload),
    onSuccess: () => {
      toast.success(`${entity.label} created`);
      qc.invalidateQueries({ queryKey: ['exam-config', entity.slug] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setModalOpen(false);
    },
    onError: (err: any) => toast.error('Create failed', err?.response?.data?.error || err?.message),
  });

  const updateMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ id, payload }: { id: string; payload: Record<string, unknown> }) => entity.update(id, payload),
    onSuccess: () => {
      toast.success(`${entity.label} updated`);
      qc.invalidateQueries({ queryKey: ['exam-config', entity.slug] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setModalOpen(false);
    },
    onError: (err: any) => toast.error('Update failed', err?.response?.data?.error || err?.message),
  });

  const deleteMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: (id: string) => entity.delete(id),
    onSuccess: () => {
      toast.success(`${entity.label} deleted`);
      qc.invalidateQueries({ queryKey: ['exam-config', entity.slug] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (err: any) => toast.error('Delete refused', err?.response?.data?.error || err?.message),
  });

  const items: any[] = data?.items || [];
  const pages: number = data?.pages || 1;
  const Icon = entity.icon;
  const Form = entity.FormComponent;

  const columns = [
    ...entity.columns,
    {
      key: 'actions',
      label: '',
      sortable: false,
      render: (r: any) => (
        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          {canUpdate && (
            <button
              type="button"
              onClick={() => { setEditingRow(r); setModalOpen(true); }}
              className="p-1.5 rounded hover:bg-amber-50 text-amber-500"
              title="Edit"
            >
              <Pencil size={15} />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() =>
                void confirmAction({
                  title: `Delete ${entity.label}?`,
                  message: 'Referenced configuration records cannot be deleted.',
                  tone: 'danger',
                  confirmLabel: 'Delete',
                }).then((c) => { if (c.confirmed) deleteMut.mutate(r._id); })
              }
              className="p-1.5 rounded hover:bg-red-50 text-red-500"
              title="Delete"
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
      <button
        type="button"
        onClick={() => navigate('/exams/configuration')}
        className="flex items-center gap-1 text-sm text-gray-500 hover:text-primary-600"
      >
        <ArrowLeft size={14} /> All Exam Configuration
      </button>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`rounded-lg p-2.5 ${entity.iconColor}`}><Icon size={20} /></div>
          <div>
            <h2 className="text-xl font-bold text-navy">{entity.label}</h2>
            <p className="text-xs text-gray-500 mt-0.5">{entity.description}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <SearchInput value={search} onChange={setSearch} placeholder={`Search ${entity.label.toLowerCase()}…`} className="w-56" />
          {canCreate && (
            <button
              type="button"
              onClick={() => { setEditingRow(null); setModalOpen(true); }}
              className="inline-flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-700"
            >
              <Plus size={16} /> New
            </button>
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        data={items}
        loading={isLoading}
        rowKey={(r: any) => r._id}
        onRowClick={canUpdate ? (r: any) => { setEditingRow(r); setModalOpen(true); } : undefined}
        emptyMessage={search ? `No ${entity.label.toLowerCase()} match "${search}".` : `No ${entity.label.toLowerCase()} configured yet.`}
      />

      {entity.cardinality === 'paged' && (
        <Pagination page={page} pages={pages} total={data?.total} limit={limit} onPageChange={setPage} onLimitChange={setLimit} />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingRow ? `Edit ${entity.singularLabel}` : `New ${entity.singularLabel}`}
        widthClass="max-w-3xl"
      >
        <Form
          key={editingRow?._id || 'create'}
          initial={editingRow}
          saving={createMut.isPending || updateMut.isPending}
          onCancel={() => setModalOpen(false)}
          onSubmit={(payload) => {
            if (editingRow) updateMut.mutate({ id: editingRow._id, payload });
            else createMut.mutate(payload);
          }}
        />
      </Modal>
    </div>
  );
}

function ExamConfigHub() {
  const navigate = useNavigate();
  const canPlatform = usePermission('platform', 'read');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-navy">Exam Configuration</h2>
        <p className="text-sm text-gray-500 mt-1">
          Validated master data for examination administration: rooms, evaluators, grade templates, centre bundles, paper blueprints, signature versions, and MOOC subjects.
        </p>
      </div>

      <div>
        <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Examination Master Data</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Object.values(ENTITIES).map((e) => {
            const Icon = e.icon;
            return (
              <button
                key={e.slug}
                type="button"
                onClick={() => navigate(`/exams/configuration/${e.slug}`)}
                className="text-left bg-white rounded-xl border-2 border-gray-200 shadow-sm p-5 hover:shadow-md hover:border-primary-300 transition-all"
              >
                <div className={`inline-flex p-2.5 rounded-lg mb-3 ${e.iconColor}`}><Icon size={22} /></div>
                <div className="font-semibold text-navy-dark">{e.label}</div>
                <p className="text-xs text-gray-500 mt-1">{e.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {canPlatform && (
        <div>
          <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Platform Naming & Award Catalogs</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              type="button"
              onClick={() => navigate('/platform/config')}
              className="text-left bg-white rounded-xl border-2 border-gray-200 shadow-sm p-5 hover:shadow-md hover:border-primary-300 transition-all"
            >
              <div className="inline-flex p-2.5 rounded-lg mb-3 bg-violet-50 text-violet-600"><Hash size={22} /></div>
              <div className="font-semibold text-navy-dark">Naming Series</div>
              <p className="text-xs text-gray-500 mt-1">Memo, PC, and transcript counters managed in Platform → Configuration.</p>
            </button>
            <button
              type="button"
              onClick={() => navigate('/platform/config')}
              className="text-left bg-white rounded-xl border-2 border-gray-200 shadow-sm p-5 hover:shadow-md hover:border-primary-300 transition-all"
            >
              <div className="inline-flex p-2.5 rounded-lg mb-3 bg-orange-50 text-orange-600"><Award size={22} /></div>
              <div className="font-semibold text-navy-dark">Award Classifications</div>
              <p className="text-xs text-gray-500 mt-1">CGPA / percentage class thresholds managed in Platform → Configuration.</p>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ExamConfigurationPage() {
  const { entity: entitySlug } = useParams<{ entity?: string }>();
  if (!entitySlug) return <ExamConfigHub />;
  const entity = ENTITIES[entitySlug];
  if (!entity) return <div className="text-sm text-gray-500">Unknown exam configuration entity: {entitySlug}</div>;
  return <EntityCRUDPage entity={entity} />;
}
