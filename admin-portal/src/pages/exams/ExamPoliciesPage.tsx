import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Plus, ShieldCheck, Lock, Copy, CheckCircle, Archive, Trash2, AlertTriangle, History, Eye,
} from 'lucide-react';
import {
  listExamPolicies,
  getExamPolicy,
  getExamPolicyHistory,
  createExamPolicy,
  updateExamPolicyVersion,
  createNextPolicyVersion,
  publishExamPolicyVersion,
  archiveExamPolicy,
  deleteExamPolicy,
} from '../../services/exams';
import { listGradeTemplates } from '../../services/exam-config';
import {
  listRegulations,
  listProgrammes,
  listDepartments,
  listAcademicYears,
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

const EXAM_TYPES = ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical', 'all'] as const;
const SECTIONS = [
  { id: 'general', label: '1. General' },
  { id: 'grading', label: '2. Grading Rules' },
  { id: 'weightage', label: '3. Marks Weightage' },
  { id: 'passing', label: '4. Passing Criteria' },
  { id: 'eligibility', label: '5. Eligibility' },
  { id: 'attempts', label: '6. Exam Attempts' },
  { id: 'fees', label: '7. Fees & Additional' },
  { id: 'approval', label: '8. Approval Hierarchy' },
  { id: 'history', label: '9. Version & Audit History' },
] as const;

const inp = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none disabled:bg-gray-100 disabled:text-gray-600';
const lbl = 'block text-xs font-medium text-gray-700 mb-1';

const DEMO_PRESET_RULES = {
  fractionalMarksRule: 'nearest',
  roundingPrecision: 2,
  maxMarks: 100,
  internalWeightage: 30,
  externalWeightage: 70,
  practicalWeightage: 0,
  internalMinPercent: 0,
  externalMinPercent: 35,
  overallMinPercent: 40,
  attendanceThreshold: 75,
  condonationThreshold: 65,
  feeClearanceRequired: true,
  academicEligibilityRequired: true,
  missingDataPolicy: 'pending_verification',
  allowApprovedExceptions: true,
  allowSupplementary: true,
  allowImprovement: true,
  maxAttempts: 5,
  attemptSelection: 'best',
  failedCreditTreatment: 'include_zero_gp',
  excludeAuditCredits: true,
  graceMarksEnabled: false,
  maxGraceMarks: 0,
  moderationEnabled: false,
  maxModerationPercent: 0,
  promotionMinCreditsPercent: 50,
  maxBacklogsForPromotion: 4,
  detentionEnabled: true,
  feeConfig: {
    feeCategoryCode: 'EXAM',
    feeStructureRef: '',
    regularFeeAmount: 1500,
    supplementaryFeePerCourse: 500,
    improvementFeePerCourse: 750,
    practicalFeePerCourse: 250,
    condonationFeeAmount: 500,
    feeBasis: 'mixed' as 'flat' | 'per_course' | 'mixed',
    lateFeeAmount: 300,
    waiverSupported: true,
  },
  approvalHierarchy: ['board_review', 'principal_approval', 'published'],
};

const POLICY_STATUS_BADGE: Record<string, string> = {
  draft: 'warning',
  active: 'success',
  retired: 'default',
};

const VERSION_STATUS_BADGE: Record<string, string> = {
  draft: 'warning',
  published: 'success',
  superseded: 'default',
};

function versionToFormState(ver: any) {
  return {
    effectiveFrom: ver.effectiveFrom ? String(ver.effectiveFrom).slice(0, 10) : '',
    effectiveTo: ver.effectiveTo ? String(ver.effectiveTo).slice(0, 10) : '',
    summary: ver.summary || '',
    gradeTemplateId: ver.gradeTemplateId || '',
    fractionalMarksRule: ver.fractionalMarksRule || 'nearest',
    roundingPrecision: ver.roundingPrecision ?? 2,
    maxMarks: ver.maxMarks ?? 100,
    internalWeightage: ver.internalWeightage ?? 30,
    externalWeightage: ver.externalWeightage ?? 70,
    practicalWeightage: ver.practicalWeightage ?? 0,
    internalMinPercent: ver.internalMinPercent ?? 0,
    externalMinPercent: ver.externalMinPercent ?? 35,
    overallMinPercent: ver.overallMinPercent ?? 40,
    attendanceThreshold: ver.attendanceThreshold ?? 75,
    condonationThreshold: ver.condonationThreshold ?? 65,
    feeClearanceRequired: ver.feeClearanceRequired ?? true,
    academicEligibilityRequired: ver.academicEligibilityRequired ?? true,
    missingDataPolicy: ver.missingDataPolicy || 'pending_verification',
    allowApprovedExceptions: ver.allowApprovedExceptions ?? true,
    allowSupplementary: ver.allowSupplementary ?? true,
    allowImprovement: ver.allowImprovement ?? true,
    maxAttempts: ver.maxAttempts ?? 5,
    attemptSelection: ver.attemptSelection || 'best',
    failedCreditTreatment: ver.failedCreditTreatment || 'include_zero_gp',
    excludeAuditCredits: ver.excludeAuditCredits ?? true,
    graceMarksEnabled: ver.graceMarksEnabled ?? false,
    maxGraceMarks: ver.maxGraceMarks ?? 0,
    moderationEnabled: ver.moderationEnabled ?? false,
    maxModerationPercent: ver.maxModerationPercent ?? 0,
    promotionMinCreditsPercent: ver.promotionMinCreditsPercent ?? 50,
    maxBacklogsForPromotion: ver.maxBacklogsForPromotion ?? 4,
    detentionEnabled: ver.detentionEnabled ?? true,
    feeConfig: {
      feeCategoryCode: ver.feeConfig?.feeCategoryCode || '',
      feeStructureRef: ver.feeConfig?.feeStructureRef || '',
      regularFeeAmount: ver.feeConfig?.regularFeeAmount ?? 1500,
      supplementaryFeePerCourse: ver.feeConfig?.supplementaryFeePerCourse ?? 500,
      improvementFeePerCourse: ver.feeConfig?.improvementFeePerCourse ?? 750,
      practicalFeePerCourse: ver.feeConfig?.practicalFeePerCourse ?? 250,
      condonationFeeAmount: ver.feeConfig?.condonationFeeAmount ?? 500,
      feeBasis: ver.feeConfig?.feeBasis ?? 'mixed',
      lateFeeAmount: ver.feeConfig?.lateFeeAmount ?? 300,
      waiverSupported: ver.feeConfig?.waiverSupported ?? true,
    },
    approvalHierarchyText: (ver.approvalHierarchy || DEMO_PRESET_RULES.approvalHierarchy).join(' → '),
  };
}

function buildVersionPayload(form: any): Record<string, unknown> {
  const hierarchy = String(form.approvalHierarchyText || '')
    .split(/→|->|,/)
    .map((s: string) => s.trim())
    .filter(Boolean);

  return {
    effectiveFrom: form.effectiveFrom || undefined,
    effectiveTo: form.effectiveTo || undefined,
    summary: form.summary || '',
    gradeTemplateId: form.gradeTemplateId || undefined,
    fractionalMarksRule: form.fractionalMarksRule,
    roundingPrecision: Number(form.roundingPrecision),
    maxMarks: Number(form.maxMarks),
    internalWeightage: Number(form.internalWeightage),
    externalWeightage: Number(form.externalWeightage),
    practicalWeightage: Number(form.practicalWeightage),
    internalMinPercent: Number(form.internalMinPercent),
    externalMinPercent: Number(form.externalMinPercent),
    overallMinPercent: Number(form.overallMinPercent),
    attendanceThreshold: Number(form.attendanceThreshold),
    condonationThreshold: Number(form.condonationThreshold),
    feeClearanceRequired: Boolean(form.feeClearanceRequired),
    academicEligibilityRequired: Boolean(form.academicEligibilityRequired),
    missingDataPolicy: form.missingDataPolicy,
    allowApprovedExceptions: Boolean(form.allowApprovedExceptions),
    allowSupplementary: Boolean(form.allowSupplementary),
    allowImprovement: Boolean(form.allowImprovement),
    maxAttempts: Number(form.maxAttempts),
    attemptSelection: form.attemptSelection,
    failedCreditTreatment: form.failedCreditTreatment,
    excludeAuditCredits: Boolean(form.excludeAuditCredits),
    graceMarksEnabled: Boolean(form.graceMarksEnabled),
    maxGraceMarks: form.graceMarksEnabled ? Number(form.maxGraceMarks) : 0,
    moderationEnabled: Boolean(form.moderationEnabled),
    maxModerationPercent: form.moderationEnabled ? Number(form.maxModerationPercent) : 0,
    promotionMinCreditsPercent: Number(form.promotionMinCreditsPercent),
    maxBacklogsForPromotion: Number(form.maxBacklogsForPromotion),
    detentionEnabled: Boolean(form.detentionEnabled),
    feeConfig: {
      feeCategoryCode: form.feeConfig?.feeCategoryCode || '',
      feeStructureRef: form.feeConfig?.feeStructureRef || '',
      regularFeeAmount: Number(form.feeConfig?.regularFeeAmount ?? 0),
      supplementaryFeePerCourse: Number(form.feeConfig?.supplementaryFeePerCourse ?? 0),
      improvementFeePerCourse: Number(form.feeConfig?.improvementFeePerCourse ?? 0),
      practicalFeePerCourse: Number(form.feeConfig?.practicalFeePerCourse ?? 0),
      condonationFeeAmount: Number(form.feeConfig?.condonationFeeAmount ?? 0),
      feeBasis: form.feeConfig?.feeBasis || 'mixed',
      lateFeeAmount: Number(form.feeConfig?.lateFeeAmount ?? 0),
      waiverSupported: Boolean(form.feeConfig?.waiverSupported ?? true),
    },
    approvalHierarchy: hierarchy.length > 0 ? hierarchy : ['board_review', 'principal_approval', 'published'],
  };
}

export default function ExamPoliciesPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canDelete = usePermission('academics', 'delete', 'exams');

  const { page, setPage, limit, setLimit, search, setSearch } = useListControls();
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [createHeader, setCreateHeader] = useState({
    code: '',
    name: '',
    description: '',
    regulationId: '',
    programmeId: '',
    departmentId: '',
    examType: 'regular',
    effectiveFromAcademicYearId: '',
    isDemoPolicy: false,
    gradeTemplateId: '',
  });

  const [selectedPolicyId, setSelectedPolicyId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<(typeof SECTIONS)[number]['id']>('general');
  const [vForm, setVForm] = useState<any | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['exam-policies', page, limit, search, statusFilter, typeFilter],
    queryFn: () =>
      listExamPolicies({
        page,
        limit,
        search,
        status: statusFilter || undefined,
        examType: typeFilter || undefined,
      }),
  });

  const { data: regsData } = useQuery({ queryKey: ['academics', 'regulations', 'all'], queryFn: () => listRegulations(1, 50) });
  const { data: progsData } = useQuery({ queryKey: ['academics', 'programmes', 'all'], queryFn: () => listProgrammes(1, 50) });
  const { data: deptsData } = useQuery({ queryKey: ['academics', 'departments', 'all'], queryFn: () => listDepartments(1, 50) });
  const { data: yearsData } = useQuery({ queryKey: ['academics', 'years', 'all'], queryFn: () => listAcademicYears(1, 50) });
  const { data: gradeTplsData } = useQuery({ queryKey: ['exam-config', 'grade-templates', 'all'], queryFn: () => listGradeTemplates(1, 50) });

  const { data: policyDetail, isLoading: detailLoading } = useQuery({
    queryKey: ['exam-policy', selectedPolicyId],
    queryFn: () => getExamPolicy(selectedPolicyId!),
    enabled: !!selectedPolicyId,
  });

  const { data: policyHistory } = useQuery({
    queryKey: ['exam-policy-history', selectedPolicyId],
    queryFn: () => getExamPolicyHistory(selectedPolicyId!),
    enabled: !!selectedPolicyId && activeSection === 'history',
  });

  const currentVersion = useMemo(() => {
    if (!policyDetail?.versions?.length) return null;
    const found = selectedVersionId
      ? policyDetail.versions.find((v: any) => v._id === selectedVersionId)
      : policyDetail.versions[0];
    return found ?? policyDetail.versions[0];
  }, [policyDetail, selectedVersionId]);

  // Synchronize editable form state when switching versions/policies
  function selectVersionForEditor(ver: any) {
    setSelectedVersionId(ver._id);
    setVForm(versionToFormState(ver));
  }

  function openPolicyDrawer(policyId: string) {
    setSelectedPolicyId(policyId);
    setSelectedVersionId(null);
    setVForm(null);
    setActiveSection('general');
  }

  const baselineForm = currentVersion ? versionToFormState(currentVersion) : null;
  const effectiveForm = vForm ?? baselineForm;

  const createPolicyMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: createExamPolicy,
    onSuccess: (created: any) => {
      toast.success('Examination policy v1 (draft) created');
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setCreateOpen(false);
      openPolicyDrawer(created._id);
    },
    onError: (err: any) => toast.error('Failed to create policy', err?.response?.data?.error || err?.message),
  });

  const saveDraftMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ policyId, versionId, payload }: { policyId: string; versionId: string; payload: Record<string, unknown> }) =>
      updateExamPolicyVersion(policyId, versionId, payload),
    onSuccess: (updated: any) => {
      toast.success(`Saved policy draft v${updated.version}`);
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      qc.invalidateQueries({ queryKey: ['exam-policy', selectedPolicyId] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setVForm(null);
    },
    onError: (err: any) => toast.error('Save failed', err?.response?.data?.error || err?.message),
  });

  const nextVersionMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ policyId, cloneFromVersionId }: { policyId: string; cloneFromVersionId?: string }) =>
      createNextPolicyVersion(policyId, { cloneFromVersionId }),
    onSuccess: (ver: any) => {
      toast.success(`Created draft version v${ver.version}`);
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      qc.invalidateQueries({ queryKey: ['exam-policy', selectedPolicyId] });
      selectVersionForEditor(ver);
    },
    onError: (err: any) => toast.error('Could not create next version', err?.response?.data?.error || err?.message),
  });

  const publishMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: ({ policyId, versionId }: { policyId: string; versionId: string }) =>
      publishExamPolicyVersion(policyId, versionId),
    onSuccess: (ver: any) => {
      toast.success(`Published version v${ver.version} (now immutable)`);
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      qc.invalidateQueries({ queryKey: ['exam-policy', selectedPolicyId] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
      setVForm(null);
    },
    onError: (err: any) => toast.error('Publish rejected', err?.response?.data?.error || err?.message),
  });

  const archiveMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: archiveExamPolicy,
    onSuccess: () => {
      toast.success('Policy retired');
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      qc.invalidateQueries({ queryKey: ['exam-policy', selectedPolicyId] });
    },
    onError: (err: any) => toast.error('Archive failed', err?.response?.data?.error || err?.message),
  });

  const deleteMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: deleteExamPolicy,
    onSuccess: () => {
      toast.success('Draft policy deleted');
      qc.invalidateQueries({ queryKey: ['exam-policies'] });
      setSelectedPolicyId(null);
    },
    onError: (err: any) => toast.error('Delete refused', err?.response?.data?.error || err?.message),
  });

  const weightTotal = effectiveForm
    ? Number(effectiveForm.internalWeightage) + Number(effectiveForm.externalWeightage) + Number(effectiveForm.practicalWeightage)
    : 100;
  const weightInvalid = Math.abs(weightTotal - 100) > 0.001;
  const thresholdInvalid = effectiveForm ? Number(effectiveForm.condonationThreshold) > Number(effectiveForm.attendanceThreshold) : false;

  const isVersionReadOnly = !currentVersion || currentVersion.status !== 'draft' || currentVersion.isReferencedBySession || !canUpdate;
  const hasUnsavedChanges = useMemo(() => {
    if (isVersionReadOnly || !effectiveForm || !baselineForm) return false;
    return JSON.stringify(buildVersionPayload(effectiveForm)) !== JSON.stringify(buildVersionPayload(baselineForm));
  }, [isVersionReadOnly, effectiveForm, baselineForm]);

  // Grade bands preview: frozen snapshot on published OR live selected GradeTemplate while editing draft
  const selectedLiveTpl = useMemo(() => {
    if (!effectiveForm?.gradeTemplateId) return null;
    return (gradeTplsData?.items || []).find((t: any) => t._id === effectiveForm.gradeTemplateId) ?? null;
  }, [gradeTplsData, effectiveForm?.gradeTemplateId]);

  const rawPreviewBands = currentVersion?.status !== 'draft'
    ? currentVersion?.gradeTemplateSnapshot?.bands || []
    : selectedLiveTpl?.bands || currentVersion?.gradeTemplateSnapshot?.bands || [];
  const previewBands = [...rawPreviewBands].sort((a: any, b: any) => Number(b.minValue) - Number(a.minValue));
  const existingDraftVersion = (policyDetail?.versions || []).find((v: any) => v.status === 'draft');

  function saveDraftChanges() {
    if (!selectedPolicyId || !currentVersion || !effectiveForm || weightInvalid || thresholdInvalid) return;
    saveDraftMut.mutate({
      policyId: selectedPolicyId,
      versionId: currentVersion._id,
      payload: buildVersionPayload(effectiveForm),
    });
  }

  async function handlePublishCurrentVersion() {
    if (!policyDetail || !currentVersion || !effectiveForm) return;
    if (weightInvalid || thresholdInvalid || !effectiveForm.gradeTemplateId) {
      toast.error('Cannot publish', 'Ensure weightages sum to 100%, condonation <= attendance, and a Grade Template is selected.');
      return;
    }

    if (hasUnsavedChanges) {
      const c = await confirmAction({
        title: `Save Draft & Publish v${currentVersion.version}?`,
        message: 'You have unsaved draft edits. Publishing will save your draft changes first, freeze its Grade Template snapshot, and make this version permanently immutable.',
        confirmLabel: 'Save & Publish',
        tone: 'primary',
      });
      if (!c.confirmed) return;
      try {
        await saveDraftMut.mutateAsync({
          policyId: policyDetail._id,
          versionId: currentVersion._id,
          payload: buildVersionPayload(effectiveForm),
        });
      } catch {
        return; // Keep unsaved changes in editor if save failed
      }
      publishMut.mutate({ policyId: policyDetail._id, versionId: currentVersion._id });
      return;
    }

    const c = await confirmAction({
      title: `Publish Policy v${currentVersion.version}?`,
      message: 'Once published, this version becomes permanently immutable and takes a frozen snapshot of its Grade Template.',
      confirmLabel: 'Publish Version',
      tone: 'primary',
    });
    if (c.confirmed) {
      publishMut.mutate({ policyId: policyDetail._id, versionId: currentVersion._id });
    }
  }

  function handleCreatePolicySubmit(e: React.FormEvent) {
    e.preventDefault();
    createPolicyMut.mutate({
      code: createHeader.code.trim().toUpperCase(),
      name: createHeader.name.trim(),
      ...(createHeader.description.trim() ? { description: createHeader.description.trim() } : {}),
      ...(createHeader.regulationId ? { regulationId: createHeader.regulationId } : {}),
      ...(createHeader.programmeId ? { programmeId: createHeader.programmeId } : {}),
      ...(createHeader.departmentId ? { departmentId: createHeader.departmentId } : {}),
      examType: createHeader.examType,
      ...(createHeader.effectiveFromAcademicYearId ? { effectiveFromAcademicYearId: createHeader.effectiveFromAcademicYearId } : {}),
      isDemoPolicy: createHeader.isDemoPolicy,
      initialVersion: {
        ...DEMO_PRESET_RULES,
        allowSupplementary: createHeader.examType !== 'improvement',
        allowImprovement: createHeader.examType !== 'supplementary',
        ...(createHeader.gradeTemplateId ? { gradeTemplateId: createHeader.gradeTemplateId } : {}),
      },
    });
  }

  const columns = [
    {
      key: 'name',
      label: 'Policy',
      render: (r: any) => (
        <div>
          <div className="font-medium text-navy flex items-center gap-2">
            {r.name}
            {r.isDemoPolicy && <Badge variant="purple">DEMO</Badge>}
          </div>
          <div className="text-[11px] font-mono text-gray-500">{r.code}</div>
        </div>
      ),
    },
    {
      key: 'scope',
      label: 'Regulation · Programme · Type',
      render: (r: any) => (
        <div className="text-xs">
          <span>{r.regulationId?.code || 'All regs'}</span>
          {' · '}
          <span>{r.programmeId?.code || 'All progs'}</span>
          {' · '}
          <span className="capitalize">{r.examType}</span>
        </div>
      ),
    },
    {
      key: 'version',
      label: 'Version',
      render: (r: any) => (
        <div className="text-xs">
          <span className="font-mono font-medium">v{r.latestVersion}</span>
          {r.activeVersionId && <span className="text-emerald-600 ml-1">(v{r.activeVersionId.version} live)</span>}
        </div>
      ),
    },
    {
      key: 'grading',
      label: 'Grading Check',
      render: (r: any) =>
        r.latestVersionDoc?.isIncompleteGrading ? (
          <Badge variant="danger">Incomplete grading</Badge>
        ) : (
          <Badge variant="success">Complete</Badge>
        ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r: any) => <Badge variant={POLICY_STATUS_BADGE[r.status]}>{r.status}</Badge>,
    },
    {
      key: 'actions',
      label: '',
      sortable: false,
      render: (r: any) => (
        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => openPolicyDrawer(r._id)} className="p-1.5 rounded hover:bg-gray-100 text-gray-600" title="Open policy editor">
            <Eye size={15} />
          </button>
          {canDelete && r.status === 'draft' && r.referencedSessionCount === 0 && (
            <button
              type="button"
              onClick={async () => {
                const c = await confirmAction({ title: 'Delete Draft Policy?', tone: 'danger', confirmLabel: 'Delete' });
                if (c.confirmed) deleteMut.mutate(r._id);
              }}
              className="p-1.5 rounded hover:bg-red-50 text-red-600"
              title="Delete draft policy"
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
            <ShieldCheck size={22} className="text-indigo-500" /> Examination Policies
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            Immutable versioned rulesets for grading, weightage, passing criteria, eligibility, attempts, fees, and approvals.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary-700 shadow-sm"
          >
            <Plus size={16} /> Create Policy
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 bg-white p-3.5 rounded-xl border border-gray-200 shadow-sm">
        <SearchInput value={search} onChange={setSearch} placeholder="Search policy code or name…" className="w-64" />
        <select aria-label="Filter policy status" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white">
          <option value="">All Statuses</option>
          {['draft', 'active', 'retired'].map((st) => <option key={st} value={st}>{st}</option>)}
        </select>
        <select aria-label="Filter exam type" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="border border-gray-300 rounded-lg px-2.5 py-2 text-xs bg-white">
          <option value="">All Exam Types</option>
          {EXAM_TYPES.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
        </select>
      </div>

      <DataTable
        columns={columns}
        data={data?.items || []}
        loading={isLoading}
        rowKey={(r: any) => r._id}
        onRowClick={(r: any) => openPolicyDrawer(r._id)}
        emptyMessage="No examination policies defined yet."
      />
      <Pagination page={page} pages={data?.pages || 1} total={data?.total} limit={limit} onPageChange={setPage} onLimitChange={setLimit} />

      {/* Create Policy Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Examination Policy (v1 Draft)" widthClass="max-w-2xl">
        <form onSubmit={handleCreatePolicySubmit} className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
            New policies start as <strong>Draft v1</strong> pre-populated with configurable DEMO baseline parameters (30/70 weightage, 35% external / 40% total, 75%/65% attendance). They are <strong>not</strong> official R18/R22 regulations — review and customise all thresholds before publishing.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Policy Code *</label>
              <input required type="text" value={createHeader.code} onChange={(e) => setCreateHeader({ ...createHeader, code: e.target.value.toUpperCase() })} placeholder="e.g. EXPOL-BTECH-REG" className={inp} />
            </div>
            <div className="md:col-span-2">
              <label className={lbl}>Policy Name *</label>
              <input required type="text" value={createHeader.name} onChange={(e) => setCreateHeader({ ...createHeader, name: e.target.value })} placeholder="e.g. B.Tech Regular Examination Policy" className={inp} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Exam Type</label>
              <select value={createHeader.examType} onChange={(e) => setCreateHeader({ ...createHeader, examType: e.target.value })} className={inp}>
                {EXAM_TYPES.map((t) => <option key={t} value={t} className="capitalize">{t}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Regulation</label>
              <select value={createHeader.regulationId} onChange={(e) => setCreateHeader({ ...createHeader, regulationId: e.target.value })} className={inp}>
                <option value="">All Regulations</option>
                {(regsData?.items || []).map((r: any) => <option key={r._id} value={r._id}>{r.code} — {r.name}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Programme</label>
              <select value={createHeader.programmeId} onChange={(e) => setCreateHeader({ ...createHeader, programmeId: e.target.value })} className={inp}>
                <option value="">All Programmes</option>
                {(progsData?.items || []).map((p: any) => <option key={p._id} value={p._id}>{p.code} — {p.name}</option>)}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Department Scope (optional)</label>
              <select value={createHeader.departmentId} onChange={(e) => setCreateHeader({ ...createHeader, departmentId: e.target.value })} className={inp}>
                <option value="">College-wide</option>
                {(deptsData?.items || []).map((d: any) => <option key={d._id} value={d._id}>{d.code} — {d.name}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Effective From Academic Year</label>
              <select value={createHeader.effectiveFromAcademicYearId} onChange={(e) => setCreateHeader({ ...createHeader, effectiveFromAcademicYearId: e.target.value })} className={inp}>
                <option value="">Select Academic Year…</option>
                {(yearsData?.items || []).map((y: any) => <option key={y._id} value={y._id}>{y.label || y.code}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label className={lbl}>Initial Grade Template (required before publishing)</label>
            <EntityPicker
              queryKey={['grade-tpl-picker']}
              fetcher={(s) => listGradeTemplates(1, 25, s)}
              value={createHeader.gradeTemplateId}
              onChange={(id) => setCreateHeader({ ...createHeader, gradeTemplateId: id })}
              getId={(g: any) => g._id}
              getLabel={(g: any) => g.name}
              getHint={(g: any) => `${g.scheme} · ${g.basis} · ${(g.bands || []).length} bands`}
              placeholder="Select a Grade Template…"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
            <input type="checkbox" checked={createHeader.isDemoPolicy} onChange={(e) => setCreateHeader({ ...createHeader, isDemoPolicy: e.target.checked })} />
            Mark explicitly as a non-official DEMO policy
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t">
            <button type="button" onClick={() => setCreateOpen(false)} className="px-4 py-2 border rounded-lg text-sm">Cancel</button>
            <button type="submit" disabled={createPolicyMut.isPending} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700">
              {createPolicyMut.isPending ? 'Creating…' : 'Create & Open Editor'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Structured 9-Section Policy Editor Drawer */}
      <Drawer
        open={!!selectedPolicyId}
        onClose={async () => {
          if (hasUnsavedChanges) {
            const c = await confirmAction({
              title: 'Discard unsaved draft edits?',
              message: 'You have unsaved changes on this policy draft. Closing now will discard them.',
              confirmLabel: 'Discard & Close',
              tone: 'danger',
            });
            if (!c.confirmed) return;
          }
          setVForm(null);
          setSelectedPolicyId(null);
        }}
        title={policyDetail ? `${policyDetail.code} — ${policyDetail.name}` : 'Examination Policy Editor'}
        description={policyDetail ? `${policyDetail.regulationId?.code || 'All Regulations'} · ${policyDetail.programmeId?.code || 'All Programmes'} · ${policyDetail.examType}` : undefined}
        widthClass="max-w-4xl"
      >
        {detailLoading || !policyDetail || !currentVersion || !effectiveForm ? (
          <div className="text-sm text-gray-500">Loading policy versions…</div>
        ) : (
          <div className="space-y-4">
            {/* Version Switcher + Actions Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-gray-50 border rounded-xl p-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs font-medium text-gray-600">Version:</label>
                <select
                  aria-label="Policy Version"
                  value={currentVersion._id}
                  onChange={async (e) => {
                    const nextId = e.target.value;
                    if (hasUnsavedChanges) {
                      const c = await confirmAction({
                        title: 'Discard unsaved draft edits?',
                        message: 'Switch version and discard unsaved changes on the current draft?',
                        confirmLabel: 'Switch & Discard',
                        tone: 'danger',
                      });
                      if (!c.confirmed) return;
                    }
                    const found = policyDetail.versions.find((v: any) => v._id === nextId);
                    if (found) selectVersionForEditor(found);
                  }}
                  className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white font-medium"
                >
                  {policyDetail.versions.map((v: any) => (
                    <option key={v._id} value={v._id}>
                      v{v.version} — {v.status.toUpperCase()} {v.isReferencedBySession ? '(Referenced)' : ''}
                    </option>
                  ))}
                </select>
                <Badge variant={VERSION_STATUS_BADGE[currentVersion.status]}>{currentVersion.status}</Badge>
                {policyDetail.isDemoPolicy && <Badge variant="purple">DEMO POLICY</Badge>}
                {hasUnsavedChanges && <Badge variant="warning">Unsaved Draft Changes</Badge>}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canUpdate && currentVersion.status === 'draft' && !currentVersion.isReferencedBySession && (
                  <>
                    <button
                      type="button"
                      onClick={() => setVForm({ ...effectiveForm, ...DEMO_PRESET_RULES, approvalHierarchyText: DEMO_PRESET_RULES.approvalHierarchy.join(' → ') })}
                      className="px-2.5 py-1.5 border border-purple-300 bg-purple-50 text-purple-800 rounded-lg text-xs font-medium hover:bg-purple-100"
                    >
                      Apply Demo Preset (Non-Official)
                    </button>
                    <button
                      type="button"
                      disabled={saveDraftMut.isPending || publishMut.isPending || !effectiveForm.gradeTemplateId || weightInvalid || thresholdInvalid}
                      onClick={handlePublishCurrentVersion}
                      title={!effectiveForm.gradeTemplateId ? 'Select a Grade Template before publishing' : hasUnsavedChanges ? 'Saves draft changes first before publishing' : `Publish v${currentVersion.version}`}
                      className="inline-flex items-center gap-1 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCircle size={13} /> {hasUnsavedChanges ? `Save & Publish v${currentVersion.version}` : `Publish v${currentVersion.version}`}
                    </button>
                  </>
                )}

                {canCreate && policyDetail.status !== 'retired' && (
                  <button
                    type="button"
                    disabled={nextVersionMut.isPending || Boolean(existingDraftVersion)}
                    title={
                      existingDraftVersion
                        ? `Draft v${existingDraftVersion.version} already exists — edit or publish it before creating another draft version.`
                        : 'Create a new editable draft version (v+1)'
                    }
                    onClick={() => nextVersionMut.mutate({ policyId: policyDetail._id, cloneFromVersionId: currentVersion._id })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 border border-indigo-300 bg-indigo-50 text-indigo-800 rounded-lg text-xs font-medium hover:bg-indigo-100 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Copy size={13} /> Create Version n+1
                  </button>
                )}

                {canUpdate && policyDetail.status !== 'retired' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const c = await confirmAction({ title: 'Retire Policy Family?', tone: 'danger', confirmLabel: 'Archive' });
                      if (c.confirmed) archiveMut.mutate(policyDetail._id);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-gray-300 bg-white text-gray-700 rounded-lg text-xs hover:bg-gray-100"
                  >
                    <Archive size={13} /> Archive
                  </button>
                )}
              </div>
            </div>

            {isVersionReadOnly && (
              <div className="flex items-center gap-2 bg-slate-100 border border-slate-300 rounded-lg px-3 py-2 text-xs text-slate-700">
                <Lock size={14} className="shrink-0" />
                <span>
                  Version v{currentVersion.version} is <strong>{currentVersion.status}</strong>
                  {currentVersion.isReferencedBySession ? ' and referenced by an examination session' : ''}. It is read-only to preserve historical examination integrity;{' '}
                  {existingDraftVersion ? (
                    <>
                      switch to{' '}
                      <button
                        type="button"
                        onClick={() => selectVersionForEditor(existingDraftVersion)}
                        className="font-semibold text-indigo-700 underline hover:text-indigo-900"
                      >
                        Draft v{existingDraftVersion.version}
                      </button>{' '}
                      to continue editing or publish before creating another version.
                    </>
                  ) : (
                    <>click <strong>Create Version n+1</strong> to draft changes.</>
                  )}
                </span>
              </div>
            )}

            {currentVersion.isIncompleteGrading && (
              <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-900">
                <AlertTriangle size={14} className="shrink-0 text-amber-600" />
                <span>
                  <strong>Incomplete Grading Configuration:</strong> Select a Grade Template with valid grade bands in Section 2 before publishing or running official result computation.
                </span>
              </div>
            )}

            {/* 9-Section Navigation */}
            <div className="flex flex-wrap gap-1.5 border-b pb-2">
              {SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => setActiveSection(sec.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    activeSection === sec.id ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {sec.label}
                </button>
              ))}
            </div>

            {/* Section Body */}
            <div className="bg-white border rounded-xl p-4 space-y-4">
              {activeSection === 'general' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className={lbl}>Effective From</label>
                      <input type="date" disabled={isVersionReadOnly} value={effectiveForm.effectiveFrom} onChange={(e) => setVForm({ ...effectiveForm, effectiveFrom: e.target.value })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Effective To</label>
                      <input type="date" disabled={isVersionReadOnly} value={effectiveForm.effectiveTo} onChange={(e) => setVForm({ ...effectiveForm, effectiveTo: e.target.value })} className={inp} />
                    </div>
                  </div>
                  <div>
                    <label className={lbl}>Version Summary / Changelog Note</label>
                    <textarea rows={3} disabled={isVersionReadOnly} value={effectiveForm.summary} onChange={(e) => setVForm({ ...effectiveForm, summary: e.target.value })} className={inp} placeholder="Describe what changed in this policy version…" />
                  </div>
                </div>
              )}

              {activeSection === 'grading' && (
                <div className="space-y-4">
                  <div>
                    <label className={lbl}>Grade Template Snapshot Source</label>
                    <select
                      disabled={isVersionReadOnly}
                      value={effectiveForm.gradeTemplateId}
                      onChange={(e) => setVForm({ ...effectiveForm, gradeTemplateId: e.target.value })}
                      className={inp}
                    >
                      <option value="">None (Flag as incomplete grading)</option>
                      {(gradeTplsData?.items || []).map((g: any) => (
                        <option key={g._id} value={g._id}>{g.name} ({g.scheme} / {g.basis})</option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={lbl}>Fractional Marks Rule</label>
                      <select disabled={isVersionReadOnly} value={effectiveForm.fractionalMarksRule} onChange={(e) => setVForm({ ...effectiveForm, fractionalMarksRule: e.target.value })} className={inp}>
                        <option value="nearest">Round Nearest</option>
                        <option value="ceiling">Ceiling</option>
                        <option value="floor">Floor</option>
                        <option value="exact">Exact</option>
                      </select>
                    </div>
                    <div>
                      <label className={lbl}>Rounding Precision</label>
                      <input type="number" min={0} max={4} disabled={isVersionReadOnly} value={effectiveForm.roundingPrecision} onChange={(e) => setVForm({ ...effectiveForm, roundingPrecision: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Maximum Subject Marks</label>
                      <input type="number" min={1} max={2000} disabled={isVersionReadOnly} value={effectiveForm.maxMarks} onChange={(e) => setVForm({ ...effectiveForm, maxMarks: Number(e.target.value) })} className={inp} />
                    </div>
                  </div>

                  {/* Grade-Band Preview Table */}
                  <div className="border rounded-lg p-3 bg-gray-50">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-navy">Grade Band Preview</span>
                      <span className="text-[11px] text-gray-500">
                        {currentVersion.status === 'draft' ? 'Previewing selected template' : 'Frozen immutable snapshot'}
                      </span>
                    </div>
                    {previewBands.length === 0 ? (
                      <div className="text-xs text-amber-700">No grade bands attached — assign a Grade Template above.</div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {previewBands.map((b: any, i: number) => (
                          <div key={i} className="bg-white border rounded px-2.5 py-1.5 text-xs flex items-center justify-between">
                            <span className="font-bold text-navy">{b.letter}</span>
                            <span className="text-gray-600">≥ {b.minValue} ({b.gradePoint ?? '—'} gp)</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeSection === 'weightage' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={lbl}>Internal Weightage (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.internalWeightage} onChange={(e) => setVForm({ ...effectiveForm, internalWeightage: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>External Weightage (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.externalWeightage} onChange={(e) => setVForm({ ...effectiveForm, externalWeightage: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Practical Weightage (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.practicalWeightage} onChange={(e) => setVForm({ ...effectiveForm, practicalWeightage: Number(e.target.value) })} className={inp} />
                    </div>
                  </div>
                  <div className={`text-xs font-medium px-3 py-2 rounded-lg border ${weightInvalid ? 'bg-red-50 border-red-200 text-red-700' : 'bg-emerald-50 border-emerald-200 text-emerald-700'}`}>
                    Weightage Total: {weightTotal}% {weightInvalid ? '— Must equal exactly 100%' : '— Valid (100%)'}
                  </div>
                </div>
              )}

              {activeSection === 'passing' && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className={lbl}>Internal Minimum (%)</label>
                    <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.internalMinPercent} onChange={(e) => setVForm({ ...effectiveForm, internalMinPercent: Number(e.target.value) })} className={inp} />
                  </div>
                  <div>
                    <label className={lbl}>External Minimum (%)</label>
                    <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.externalMinPercent} onChange={(e) => setVForm({ ...effectiveForm, externalMinPercent: Number(e.target.value) })} className={inp} />
                  </div>
                  <div>
                    <label className={lbl}>Overall Minimum (%)</label>
                    <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.overallMinPercent} onChange={(e) => setVForm({ ...effectiveForm, overallMinPercent: Number(e.target.value) })} className={inp} />
                  </div>
                </div>
              )}

              {activeSection === 'eligibility' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={lbl}>Attendance Threshold (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.attendanceThreshold} onChange={(e) => setVForm({ ...effectiveForm, attendanceThreshold: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Condonation Minimum (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.condonationThreshold} onChange={(e) => setVForm({ ...effectiveForm, condonationThreshold: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Missing-Data Handling</label>
                      <select disabled={isVersionReadOnly} value={effectiveForm.missingDataPolicy} onChange={(e) => setVForm({ ...effectiveForm, missingDataPolicy: e.target.value })} className={inp}>
                        <option value="pending_verification">Pending Verification</option>
                        <option value="block">Block Automatically</option>
                      </select>
                    </div>
                  </div>
                  {thresholdInvalid && (
                    <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded p-2">
                      Condonation threshold cannot exceed attendance threshold.
                    </div>
                  )}
                  <div className="flex flex-wrap gap-4 text-xs pt-1">
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.feeClearanceRequired} onChange={(e) => setVForm({ ...effectiveForm, feeClearanceRequired: e.target.checked })} /> Fee clearance required</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.academicEligibilityRequired} onChange={(e) => setVForm({ ...effectiveForm, academicEligibilityRequired: e.target.checked })} /> Academic prerequisites required</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.allowApprovedExceptions} onChange={(e) => setVForm({ ...effectiveForm, allowApprovedExceptions: e.target.checked })} /> Allow approved overrides</label>
                  </div>
                </div>
              )}

              {activeSection === 'attempts' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className={lbl}>Attempt Selection</label>
                      <select disabled={isVersionReadOnly} value={effectiveForm.attemptSelection} onChange={(e) => setVForm({ ...effectiveForm, attemptSelection: e.target.value })} className={inp}>
                        <option value="best">Best Attempt Grade Points</option>
                        <option value="latest">Latest Attempt Grade Points</option>
                      </select>
                    </div>
                    <div>
                      <label className={lbl}>Failed Credit Treatment</label>
                      <select disabled={isVersionReadOnly} value={effectiveForm.failedCreditTreatment} onChange={(e) => setVForm({ ...effectiveForm, failedCreditTreatment: e.target.value })} className={inp}>
                        <option value="include_zero_gp">Include Failed Credits (0 GP)</option>
                        <option value="exclude_denominator">Exclude From Denominator</option>
                      </select>
                    </div>
                    <div>
                      <label className={lbl}>Max Allowed Attempts</label>
                      <input type="number" min={1} max={20} disabled={isVersionReadOnly} value={effectiveForm.maxAttempts} onChange={(e) => setVForm({ ...effectiveForm, maxAttempts: Number(e.target.value) })} className={inp} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs pt-1">
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.allowSupplementary} onChange={(e) => setVForm({ ...effectiveForm, allowSupplementary: e.target.checked })} /> Supplementary enabled</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.allowImprovement} onChange={(e) => setVForm({ ...effectiveForm, allowImprovement: e.target.checked })} /> Improvement enabled</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.excludeAuditCredits} onChange={(e) => setVForm({ ...effectiveForm, excludeAuditCredits: e.target.checked })} /> Exclude audit/zero credits</label>
                  </div>
                </div>
              )}

              {activeSection === 'fees' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label className={lbl}>Regular Fee (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.regularFeeAmount ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, regularFeeAmount: Number(e.target.value) } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Supplementary / Course (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.supplementaryFeePerCourse ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, supplementaryFeePerCourse: Number(e.target.value) } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Improvement / Course (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.improvementFeePerCourse ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, improvementFeePerCourse: Number(e.target.value) } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Late Fee Penalty (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.lateFeeAmount ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, lateFeeAmount: Number(e.target.value) } })} className={inp} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label className={lbl}>Practical Fee / Course (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.practicalFeePerCourse ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, practicalFeePerCourse: Number(e.target.value) } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Condonation Fee (₹)</label>
                      <input type="number" min={0} disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.condonationFeeAmount ?? 0} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, condonationFeeAmount: Number(e.target.value) } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Fee Computation Basis</label>
                      <select disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.feeBasis || 'mixed'} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, feeBasis: e.target.value } })} className={inp}>
                        <option value="mixed">Mixed (Base + Per-Course / Practical)</option>
                        <option value="flat">Flat Package Rate</option>
                        <option value="per_course">Per Registered Course</option>
                      </select>
                    </div>
                    <div className="flex items-end pb-1.5">
                      <label className="flex items-center gap-2 text-xs">
                        <input type="checkbox" disabled={isVersionReadOnly} checked={Boolean(effectiveForm.feeConfig?.waiverSupported ?? true)} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, waiverSupported: e.target.checked } })} /> Waiver supported
                      </label>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label className={lbl}>Finance Fee Code Ref</label>
                      <input type="text" disabled={isVersionReadOnly} value={effectiveForm.feeConfig?.feeCategoryCode || ''} onChange={(e) => setVForm({ ...effectiveForm, feeConfig: { ...effectiveForm.feeConfig, feeCategoryCode: e.target.value } })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Max Backlogs for Promotion</label>
                      <input type="number" min={0} max={50} disabled={isVersionReadOnly} value={effectiveForm.maxBacklogsForPromotion} onChange={(e) => setVForm({ ...effectiveForm, maxBacklogsForPromotion: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Promotion Min Credits (%)</label>
                      <input type="number" min={0} max={100} disabled={isVersionReadOnly} value={effectiveForm.promotionMinCreditsPercent} onChange={(e) => setVForm({ ...effectiveForm, promotionMinCreditsPercent: Number(e.target.value) })} className={inp} />
                    </div>
                    <div>
                      <label className={lbl}>Max Grace Marks</label>
                      <input type="number" min={0} max={25} disabled={isVersionReadOnly || !effectiveForm.graceMarksEnabled} value={effectiveForm.graceMarksEnabled ? effectiveForm.maxGraceMarks : 0} onChange={(e) => setVForm({ ...effectiveForm, maxGraceMarks: Number(e.target.value) })} className={inp} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs">
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.graceMarksEnabled} onChange={(e) => setVForm({ ...effectiveForm, graceMarksEnabled: e.target.checked, maxGraceMarks: e.target.checked ? effectiveForm.maxGraceMarks : 0 })} /> Enable grace marks</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.moderationEnabled} onChange={(e) => setVForm({ ...effectiveForm, moderationEnabled: e.target.checked, maxModerationPercent: e.target.checked ? effectiveForm.maxModerationPercent : 0 })} /> Enable moderation</label>
                    <label className="flex items-center gap-2"><input type="checkbox" disabled={isVersionReadOnly} checked={effectiveForm.detentionEnabled} onChange={(e) => setVForm({ ...effectiveForm, detentionEnabled: e.target.checked })} /> Detention enabled</label>
                  </div>
                </div>
              )}

              {activeSection === 'approval' && (
                <div className="space-y-3">
                  <label className={lbl}>Result Approval Hierarchy (arrow or comma separated stages)</label>
                  <input
                    type="text"
                    disabled={isVersionReadOnly}
                    value={effectiveForm.approvalHierarchyText}
                    onChange={(e) => setVForm({ ...effectiveForm, approvalHierarchyText: e.target.value })}
                    className={inp}
                  />
                  <p className="text-xs text-gray-500">
                    Controls the ordered sign-off pipeline for official results (for example: <code>board_review → principal_approval → published</code>).
                  </p>
                </div>
              )}

              {activeSection === 'history' && (
                <div className="space-y-4">
                  {(policyDetail.referencedSessions || []).length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold uppercase text-gray-500 mb-2">Session Version Pins (Preserved History)</h4>
                      <div className="space-y-1.5">
                        {policyDetail.referencedSessions.map((ses: any) => (
                          <div key={ses._id} className="flex items-center justify-between text-xs border rounded-lg px-3 py-2 bg-indigo-50/40">
                            <div>
                              <span className="font-mono font-medium text-navy">{ses.code}</span> · {ses.name}
                            </div>
                            <span className="text-gray-600 font-medium">
                              Pinned to v{ses.examPolicyVersion ?? 'latest'} ({ses.status.replace('_', ' ')})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <h4 className="text-xs font-semibold uppercase text-gray-500 mb-2">Version Ledger</h4>
                    <div className="space-y-1.5">
                      {policyDetail.versions.map((v: any) => (
                        <div key={v._id} className="flex items-center justify-between text-xs border rounded-lg px-3 py-2 bg-gray-50">
                          <div>
                            <strong>v{v.version}</strong> · <Badge variant={VERSION_STATUS_BADGE[v.status]}>{v.status}</Badge>
                            {v.summary && <span className="ml-2 text-gray-600">{v.summary}</span>}
                          </div>
                          <span className="text-gray-400">{new Date(v.updatedAt || v.createdAt).toLocaleDateString('en-IN')}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase text-gray-500 mb-2 flex items-center gap-1.5">
                      <History size={13} /> Policy Audit Log
                    </h4>
                    <div className="space-y-1.5 max-h-52 overflow-y-auto">
                      {(policyHistory?.items || []).map((log: any) => (
                        <div key={log._id} className="border rounded-lg p-2.5 text-xs">
                          <div className="flex justify-between">
                            <span><Badge variant="info">{log.action}</Badge> <strong>{log.entityName}</strong></span>
                            <span className="text-gray-400">{new Date(log.timestamp).toLocaleString('en-IN')}</span>
                          </div>
                          <div className="text-gray-500 mt-1">Performed by {log.performedBy}</div>
                        </div>
                      ))}
                      {(policyHistory?.items || []).length === 0 && <div className="text-xs text-gray-400">No audit history entries found.</div>}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {!isVersionReadOnly && activeSection !== 'history' && (
              <div className="flex justify-end gap-2 pt-2 border-t">
                <button
                  type="button"
                  disabled={saveDraftMut.isPending || weightInvalid || thresholdInvalid}
                  onClick={saveDraftChanges}
                  className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                >
                  {saveDraftMut.isPending ? 'Saving Draft…' : `Save Draft v${currentVersion.version}`}
                </button>
              </div>
            )}
          </div>
        )}
      </Drawer>
    </div>
  );
}
