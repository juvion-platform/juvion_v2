import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { AuditLog, createAuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import {
  ExamPolicy,
  ExamPolicyVersion,
  IExamPolicy,
  IExamPolicyVersion,
  IGradeTemplateSnapshot,
  DEMO_EXAM_POLICY_DEFAULTS,
} from '../../models/academic-ops/ExamPolicy';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { Regulation } from '../../models/academic-structure/Regulation';
import { Programme } from '../../models/academic-structure/Programme';
import { Department } from '../../models/academic-structure/Department';
import { AcademicYear } from '../../models/academic-structure/AcademicYear';
import { assertCollegeRef, escapeRegex } from './exam-refs';

async function resolveGradeSnapshot(
  collegeId: string,
  gradeTemplateId: string | Types.ObjectId | undefined | null,
): Promise<{ gradeTemplateSnapshot?: IGradeTemplateSnapshot; isIncompleteGrading: boolean }> {
  if (!gradeTemplateId) {
    return { gradeTemplateSnapshot: undefined, isIncompleteGrading: true };
  }
  await assertCollegeRef(GradeTemplate, collegeId, gradeTemplateId, 'gradeTemplateId');
  const tpl = await GradeTemplate.findOne({ _id: gradeTemplateId, collegeId }).lean();
  if (!tpl) throw new AppError(400, 'Grade template not found');
  const snapshot: IGradeTemplateSnapshot = {
    templateId: tpl._id as Types.ObjectId,
    name: tpl.name,
    scheme: tpl.scheme,
    basis: tpl.basis,
    maxMarks: tpl.maxMarks,
    bands: (tpl.bands ?? []).map((b) => ({
      letter: b.letter,
      minValue: b.minValue,
      gradePoint: b.gradePoint,
      remark: b.remark,
    })),
  };
  return {
    gradeTemplateSnapshot: snapshot,
    isIncompleteGrading: snapshot.bands.length === 0,
  };
}

export function checkPolicySessionCompatibility(
  policy: {
    status?: string;
    examType: string;
    regulationId?: unknown;
    programmeId?: unknown;
    departmentId?: unknown;
  },
  versionRules: { allowSupplementary?: boolean; allowImprovement?: boolean } | null | undefined,
  session: {
    examType?: string;
    regulationId?: unknown;
    programmeIds?: unknown[];
    departmentIds?: unknown[];
  },
): string | null {
  if (policy.status === 'retired') {
    return 'Retired examination policies cannot be assigned to an examination session';
  }
  const refId = (val: unknown): string | null => {
    if (!val) return null;
    if (typeof val === 'object' && val !== null && '_id' in (val as any)) {
      return String((val as any)._id);
    }
    return String(val);
  };

  const sReg = refId(session.regulationId);
  const pReg = refId(policy.regulationId);
  if (sReg && pReg && sReg !== pReg) {
    return 'Selected examination policy belongs to a different regulation than the session';
  }

  const pProg = refId(policy.programmeId);
  if (Array.isArray(session.programmeIds) && session.programmeIds.length > 0 && pProg) {
    const allowed = new Set(session.programmeIds.map((p) => refId(p)).filter(Boolean));
    if (!allowed.has(pProg)) {
      return 'Selected examination policy is scoped to a programme not included in this session';
    }
  }

  const pDept = refId(policy.departmentId);
  if (Array.isArray(session.departmentIds) && session.departmentIds.length > 0 && pDept) {
    const allowed = new Set(session.departmentIds.map((d) => refId(d)).filter(Boolean));
    if (!allowed.has(pDept)) {
      return 'Selected examination policy is scoped to a department not included in this session';
    }
  }

  if (session.examType) {
    if (policy.examType === 'all' || policy.examType === session.examType) {
      return null;
    }
    if (policy.examType === 'supplementary' && session.examType === 'improvement') {
      if (versionRules?.allowImprovement === true) return null;
      return 'Supplementary examination policy cannot be assigned to an improvement examination unless explicitly enabled (allowImprovement)';
    }
    if (policy.examType === 'regular' && session.examType === 'supplementary') {
      if (versionRules?.allowSupplementary === true) return null;
      return 'Regular examination policy does not permit supplementary examinations';
    }
    if (policy.examType === 'regular' && session.examType === 'improvement') {
      if (versionRules?.allowImprovement === true) return null;
      return 'Regular examination policy does not permit improvement examinations';
    }
    return `Examination policy type "${policy.examType}" is incompatible with "${session.examType}" examination sessions`;
  }

  return null;
}

export interface ListPoliciesParams {
  page?: number;
  limit?: number;
  search?: string;
  regulationId?: string;
  programmeId?: string;
  departmentId?: string;
  examType?: string;
  status?: string;
  excludeRetired?: boolean;
  compatibleExamType?: string;
  compatibleRegulationId?: string;
  compatibleProgrammeIds?: string[];
  compatibleDepartmentIds?: string[];
}

export async function listExamPolicies(collegeId: string, params: ListPoliciesParams) {
  const {
    page = 1,
    limit = 20,
    search,
    regulationId,
    programmeId,
    departmentId,
    examType,
    status,
    excludeRetired,
    compatibleExamType,
    compatibleRegulationId,
    compatibleProgrammeIds,
    compatibleDepartmentIds,
  } = params;
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  const andClauses: Record<string, unknown>[] = [];

  if (regulationId && Types.ObjectId.isValid(regulationId)) filter.regulationId = regulationId;
  if (programmeId && Types.ObjectId.isValid(programmeId)) filter.programmeId = programmeId;
  if (departmentId && Types.ObjectId.isValid(departmentId)) filter.departmentId = departmentId;
  if (examType) filter.examType = examType;
  if (status) filter.status = status;
  else if (excludeRetired) filter.status = { $ne: 'retired' };

  if (compatibleRegulationId && Types.ObjectId.isValid(compatibleRegulationId)) {
    andClauses.push({
      $or: [{ regulationId: compatibleRegulationId }, { regulationId: null }, { regulationId: { $exists: false } }],
    });
  }
  if (compatibleProgrammeIds && compatibleProgrammeIds.length > 0) {
    const valid = compatibleProgrammeIds.filter((id) => Types.ObjectId.isValid(id));
    if (valid.length > 0) {
      andClauses.push({
        $or: [{ programmeId: { $in: valid } }, { programmeId: null }, { programmeId: { $exists: false } }],
      });
    }
  }
  if (compatibleDepartmentIds && compatibleDepartmentIds.length > 0) {
    const valid = compatibleDepartmentIds.filter((id) => Types.ObjectId.isValid(id));
    if (valid.length > 0) {
      andClauses.push({
        $or: [{ departmentId: { $in: valid } }, { departmentId: null }, { departmentId: { $exists: false } }],
      });
    }
  }
  if (compatibleExamType && !examType) {
    const candidateTypes = [compatibleExamType, 'all'];
    if (compatibleExamType === 'improvement') candidateTypes.push('supplementary', 'regular');
    if (compatibleExamType === 'supplementary') candidateTypes.push('regular');
    filter.examType = { $in: candidateTypes };
  }
  if (search?.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    andClauses.push({ $or: [{ code: rx }, { name: rx }, { description: rx }] });
  }
  if (andClauses.length > 0) {
    filter.$and = andClauses;
  }

  const res = await paginate(ExamPolicy, filter, page, limit, { updatedAt: -1 }, [
    { path: 'regulationId', select: 'code name' },
    { path: 'programmeId', select: 'code name' },
    { path: 'departmentId', select: 'code name' },
    { path: 'effectiveFromAcademicYearId', select: 'code label' },
    { path: 'effectiveToAcademicYearId', select: 'code label' },
    { path: 'activeVersionId' },
  ]);

  const policyIds = res.items.map((p: any) => p._id);
  const [versions, sessionUsage] = policyIds.length
    ? await Promise.all([
        ExamPolicyVersion.find({ collegeId, policyId: { $in: policyIds } })
          .sort({ version: -1 })
          .lean(),
        ExamSession.aggregate([
          { $match: { collegeId: new Types.ObjectId(collegeId), examPolicyId: { $in: policyIds } } },
          { $group: { _id: '$examPolicyId', count: { $sum: 1 } } },
        ]),
      ])
    : [[], []];

  const versionMap = new Map<string, any[]>();
  for (const v of versions) {
    const key = String(v.policyId);
    const list = versionMap.get(key) ?? [];
    list.push(v);
    versionMap.set(key, list);
  }
  const usageMap = new Map<string, number>(sessionUsage.map((u: any) => [String(u._id), u.count]));

  const mapped = res.items.map((item: any) => {
    const obj = typeof item.toObject === 'function' ? item.toObject() : item;
    const pid = String(obj._id);
    const vers = versionMap.get(pid) ?? [];
    const latestDoc = vers[0] ?? null;
    const effectiveVer = obj.activeVersionId && typeof obj.activeVersionId === 'object' ? obj.activeVersionId : latestDoc;
    return {
      ...obj,
      versions: vers,
      latestVersionDoc: latestDoc,
      effectiveVersionRules: effectiveVer
        ? {
            allowSupplementary: Boolean(effectiveVer.allowSupplementary),
            allowImprovement: Boolean(effectiveVer.allowImprovement),
          }
        : null,
      referencedSessionCount: usageMap.get(pid) ?? 0,
    };
  });

  const filteredItems = compatibleExamType
    ? mapped.filter(
        (p: any) =>
          checkPolicySessionCompatibility(p, p.effectiveVersionRules, {
            examType: compatibleExamType,
            regulationId: compatibleRegulationId,
            programmeIds: compatibleProgrammeIds,
            departmentIds: compatibleDepartmentIds,
          }) === null,
      )
    : mapped;

  return {
    ...res,
    items: filteredItems,
    ...(compatibleExamType ? { total: filteredItems.length } : {}),
  };
}

export async function getExamPolicy(collegeId: string, id: string): Promise<Record<string, unknown>> {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid policy identifier');
  const policy = await ExamPolicy.findOne({ _id: id, collegeId })
    .populate('regulationId', 'code name')
    .populate('programmeId', 'code name')
    .populate('departmentId', 'code name')
    .populate('effectiveFromAcademicYearId', 'code label')
    .populate('effectiveToAcademicYearId', 'code label')
    .populate('activeVersionId');
  if (!policy) throw new AppError(404, 'Examination policy not found');

  const [versions, sessions] = await Promise.all([
    ExamPolicyVersion.find({ collegeId, policyId: id }).sort({ version: -1 }).lean(),
    ExamSession.find({ collegeId, examPolicyId: id })
      .select('code name examType examPolicyVersion status')
      .lean(),
  ]);

  const referencedByVersion = new Set(sessions.map((s) => s.examPolicyVersion).filter(Boolean));
  const enrichedVersions = versions.map((v) => ({
    ...v,
    isReferencedBySession: referencedByVersion.has(v.version),
  }));

  return {
    ...policy.toObject(),
    versions: enrichedVersions,
    referencedSessions: sessions,
  };
}

export async function getExamPolicyHistory(collegeId: string, id: string) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid policy identifier');
  const exists = await ExamPolicy.exists({ _id: id, collegeId });
  if (!exists) throw new AppError(404, 'Examination policy not found');
  const versionIds = (await ExamPolicyVersion.find({ collegeId, policyId: id }).select('_id').lean()).map((v) => String(v._id));
  const items = await AuditLog.find({
    collegeId,
    $or: [
      { entityType: 'ExamPolicy', entityId: id },
      ...(versionIds.length ? [{ entityType: 'ExamPolicyVersion', entityId: { $in: versionIds } }] : []),
    ],
  })
    .sort({ timestamp: -1 })
    .limit(50)
    .lean();
  return { items };
}

export async function createExamPolicy(
  collegeId: string,
  payload: Partial<IExamPolicy> & { initialVersion?: Partial<IExamPolicyVersion> },
  actor: { userId?: string; userName: string },
) {
  await Promise.all([
    assertCollegeRef(Regulation, collegeId, payload.regulationId, 'regulationId'),
    assertCollegeRef(Programme, collegeId, payload.programmeId, 'programmeId'),
    assertCollegeRef(Department, collegeId, payload.departmentId, 'departmentId'),
    assertCollegeRef(AcademicYear, collegeId, payload.effectiveFromAcademicYearId, 'effectiveFromAcademicYearId'),
    assertCollegeRef(AcademicYear, collegeId, payload.effectiveToAcademicYearId, 'effectiveToAcademicYearId'),
  ]);

  const vInput = payload.initialVersion ?? {};
  const { gradeTemplateSnapshot, isIncompleteGrading } = await resolveGradeSnapshot(collegeId, vInput.gradeTemplateId as any);

  let policy: IExamPolicy;
  try {
    policy = await ExamPolicy.create({
      collegeId,
      code: payload.code,
      name: payload.name,
      description: payload.description,
      regulationId: payload.regulationId,
      programmeId: payload.programmeId,
      departmentId: payload.departmentId,
      examType: payload.examType ?? 'regular',
      effectiveFromAcademicYearId: payload.effectiveFromAcademicYearId,
      effectiveToAcademicYearId: payload.effectiveToAcademicYearId,
      isDemoPolicy: payload.isDemoPolicy ?? false,
      latestVersion: 1,
      status: 'draft',
      createdBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, 'An examination policy with this code already exists in this institution');
    }
    throw err;
  }

  let version: IExamPolicyVersion;
  const effectivePolicyType = payload.examType ?? 'regular';
  const defaultTypeAttemptFlags = {
    allowSupplementary:
      vInput.allowSupplementary !== undefined
        ? vInput.allowSupplementary
        : effectivePolicyType !== 'improvement',
    allowImprovement:
      vInput.allowImprovement !== undefined
        ? vInput.allowImprovement
        : effectivePolicyType !== 'supplementary',
  };
  try {
    version = await ExamPolicyVersion.create({
      ...DEMO_EXAM_POLICY_DEFAULTS,
      ...vInput,
      ...defaultTypeAttemptFlags,
      collegeId,
      policyId: policy._id,
      version: 1,
      status: 'draft',
      gradeTemplateId: vInput.gradeTemplateId,
      gradeTemplateSnapshot,
      isIncompleteGrading,
      createdBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    });
  } catch (err) {
    await ExamPolicy.deleteOne({ _id: policy._id });
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicy',
    entityId: String(policy._id),
    entityName: `${policy.code} — ${policy.name}`,
    action: 'create',
    changes: [{ field: 'version', displayName: 'Version', oldValue: null, newValue: 'v1 (draft)' }],
    performedBy: actor.userName,
  });

  return { ...policy.toObject(), versions: [version.toObject()] };
}

async function assertVersionMutable(collegeId: string, policyId: string, versionDoc: IExamPolicyVersion) {
  if (versionDoc.status !== 'draft') {
    throw new AppError(
      409,
      `Policy version v${versionDoc.version} is ${versionDoc.status} and immutable; create version n+1 instead`,
    );
  }
  const usedBySession = await ExamSession.exists({
    collegeId,
    examPolicyId: policyId,
    examPolicyVersion: versionDoc.version,
  });
  if (usedBySession) {
    throw new AppError(
      409,
      `Policy version v${versionDoc.version} is referenced by an examination session and cannot be modified; create version n+1 instead`,
    );
  }
}

export async function updateExamPolicyVersion(
  collegeId: string,
  policyId: string,
  versionId: string,
  patch: Partial<IExamPolicyVersion>,
  actor: { userId?: string; userName: string },
) {
  if (!Types.ObjectId.isValid(policyId) || !Types.ObjectId.isValid(versionId)) {
    throw new AppError(400, 'Invalid policy or version identifier');
  }
  const [policy, versionDoc] = await Promise.all([
    ExamPolicy.findOne({ _id: policyId, collegeId }),
    ExamPolicyVersion.findOne({ _id: versionId, policyId, collegeId }),
  ]);
  if (!policy || !versionDoc) throw new AppError(404, 'Examination policy version not found');

  await assertVersionMutable(collegeId, policyId, versionDoc);

  // Merge weightages and thresholds cleanly before saving so partial PATCHes cannot violate invariants
  const iw = patch.internalWeightage ?? versionDoc.internalWeightage;
  const ew = patch.externalWeightage ?? versionDoc.externalWeightage;
  const pw = patch.practicalWeightage ?? versionDoc.practicalWeightage;
  if (Math.abs(iw + ew + pw - 100) > 0.001) {
    throw new AppError(400, `Marks weightages (internal ${iw}% + external ${ew}% + practical ${pw}%) must total 100%`);
  }

  const att = patch.attendanceThreshold ?? versionDoc.attendanceThreshold;
  const cond = patch.condonationThreshold ?? versionDoc.condonationThreshold;
  if (cond > att) {
    throw new AppError(400, 'Condonation threshold cannot exceed attendance threshold');
  }

  let snapshotFields: Partial<IExamPolicyVersion> = {};
  if ('gradeTemplateId' in patch) {
    const resolved = await resolveGradeSnapshot(collegeId, patch.gradeTemplateId as any);
    snapshotFields = {
      gradeTemplateId: patch.gradeTemplateId || undefined,
      gradeTemplateSnapshot: resolved.gradeTemplateSnapshot,
      isIncompleteGrading: resolved.isIncompleteGrading,
    };
  }

  const updateSet: Record<string, unknown> = {
    ...patch,
    ...snapshotFields,
    updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
  };
  if ('gradeTemplateId' in patch && !patch.gradeTemplateId) {
    updateSet.gradeTemplateId = null;
    updateSet.gradeTemplateSnapshot = null;
  }

  const updated = await ExamPolicyVersion.findOneAndUpdate(
    { _id: versionId, policyId, collegeId, status: 'draft' },
    { $set: updateSet },
    { new: true, runValidators: true },
  );
  if (!updated) throw new AppError(409, 'Policy version changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicyVersion',
    entityId: String(updated._id),
    entityName: `${policy.code} v${updated.version}`,
    action: 'update',
    changes: [],
    performedBy: actor.userName,
  });

  return updated;
}

export async function createNextPolicyVersion(
  collegeId: string,
  policyId: string,
  options: { cloneFromVersionId?: string; summary?: string; overrides?: Partial<IExamPolicyVersion> },
  actor: { userId?: string; userName: string },
) {
  if (!Types.ObjectId.isValid(policyId)) throw new AppError(400, 'Invalid policy identifier');
  const policy = await ExamPolicy.findOne({ _id: policyId, collegeId });
  if (!policy) throw new AppError(404, 'Examination policy not found');
  if (policy.status === 'retired') {
    throw new AppError(409, 'Cannot create a new version on a retired policy');
  }

  const existingDraft = await ExamPolicyVersion.findOne({ collegeId, policyId, status: 'draft' });
  if (existingDraft) {
    throw new AppError(409, `Draft version v${existingDraft.version} already exists; edit or publish it before creating another`);
  }

  let source: IExamPolicyVersion | null = null;
  if (options.cloneFromVersionId) {
    if (!Types.ObjectId.isValid(options.cloneFromVersionId)) {
      throw new AppError(400, 'Invalid cloneFromVersionId identifier');
    }
    source = await ExamPolicyVersion.findOne({ _id: options.cloneFromVersionId, policyId, collegeId });
    if (!source) throw new AppError(404, 'Source policy version to clone not found');
  } else if (policy.activeVersionId) {
    source = await ExamPolicyVersion.findOne({ _id: policy.activeVersionId, policyId, collegeId });
  }
  if (!source) {
    source = await ExamPolicyVersion.findOne({ policyId, collegeId }).sort({ version: -1 });
  }
  if (!source) throw new AppError(404, 'Base policy version not found');

  const sourceObj = source.toObject();
  delete (sourceObj as any)._id;
  delete (sourceObj as any).createdAt;
  delete (sourceObj as any).updatedAt;
  delete (sourceObj as any).publishedAt;
  delete (sourceObj as any).publishedBy;

  const nextVersionNum = policy.latestVersion + 1;
  const overrides = options.overrides ?? {};

  const mergedIw = overrides.internalWeightage ?? sourceObj.internalWeightage;
  const mergedEw = overrides.externalWeightage ?? sourceObj.externalWeightage;
  const mergedPw = overrides.practicalWeightage ?? sourceObj.practicalWeightage;
  if (Math.abs(mergedIw + mergedEw + mergedPw - 100) > 0.001) {
    throw new AppError(400, `Marks weightages (internal ${mergedIw}% + external ${mergedEw}% + practical ${mergedPw}%) must total 100%`);
  }
  const mergedAtt = overrides.attendanceThreshold ?? sourceObj.attendanceThreshold;
  const mergedCond = overrides.condonationThreshold ?? sourceObj.condonationThreshold;
  if (mergedCond > mergedAtt) {
    throw new AppError(400, 'Condonation threshold cannot exceed attendance threshold');
  }

  let snapshotFields: Partial<IExamPolicyVersion> = {};
  if ('gradeTemplateId' in overrides) {
    snapshotFields = await resolveGradeSnapshot(collegeId, overrides.gradeTemplateId as any);
  }

  let created: IExamPolicyVersion;
  try {
    created = await ExamPolicyVersion.create({
      ...sourceObj,
      ...overrides,
      ...snapshotFields,
      collegeId,
      policyId,
      version: nextVersionNum,
      status: 'draft',
      summary: options.summary ?? overrides.summary ?? `Cloned from v${source.version}`,
      createdBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, 'Policy version was created concurrently; reload and retry');
    }
    throw err;
  }

  await ExamPolicy.updateOne(
    { _id: policyId, collegeId },
    { $set: { latestVersion: nextVersionNum, updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined } },
  );

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicyVersion',
    entityId: String(created._id),
    entityName: `${policy.code} v${created.version}`,
    action: 'create',
    changes: [{ field: 'version', displayName: 'New Version', oldValue: source.version, newValue: nextVersionNum }],
    performedBy: actor.userName,
  });

  return created;
}

export async function publishExamPolicyVersion(
  collegeId: string,
  policyId: string,
  versionId: string,
  actor: { userId?: string; userName: string },
) {
  if (!Types.ObjectId.isValid(policyId) || !Types.ObjectId.isValid(versionId)) {
    throw new AppError(400, 'Invalid policy or version identifier');
  }
  const [policy, versionDoc] = await Promise.all([
    ExamPolicy.findOne({ _id: policyId, collegeId }),
    ExamPolicyVersion.findOne({ _id: versionId, policyId, collegeId }),
  ]);
  if (!policy || !versionDoc) throw new AppError(404, 'Examination policy version not found');
  if (versionDoc.status !== 'draft') {
    throw new AppError(409, `Version v${versionDoc.version} is already ${versionDoc.status}`);
  }

  // Refresh & freeze grade template snapshot at publication time if a template is linked
  let snapshot = versionDoc.gradeTemplateSnapshot;
  let isIncomplete = versionDoc.isIncompleteGrading;
  if (versionDoc.gradeTemplateId) {
    const resolved = await resolveGradeSnapshot(collegeId, versionDoc.gradeTemplateId);
    snapshot = resolved.gradeTemplateSnapshot;
    isIncomplete = resolved.isIncompleteGrading;
  }

  if (isIncomplete || !snapshot || snapshot.bands.length === 0) {
    throw new AppError(400, 'Cannot publish a policy without a complete grading scale (assign an active Grade Template with bands first)');
  }

  const weightSum = versionDoc.internalWeightage + versionDoc.externalWeightage + versionDoc.practicalWeightage;
  if (Math.abs(weightSum - 100) > 0.001) {
    throw new AppError(400, `Cannot publish: marks weightages must total 100% (currently ${weightSum}%)`);
  }

  // Atomically publish target draft FIRST, then supersede any older published versions
  const published = await ExamPolicyVersion.findOneAndUpdate(
    { _id: versionId, policyId, collegeId, status: 'draft' },
    {
      $set: {
        status: 'published',
        gradeTemplateSnapshot: snapshot,
        isIncompleteGrading: false,
        publishedAt: new Date(),
        publishedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      },
    },
    { new: true },
  );
  if (!published) throw new AppError(409, 'Policy version state changed concurrently');

  await ExamPolicyVersion.updateMany(
    { collegeId, policyId, status: 'published', _id: { $ne: versionId } },
    { $set: { status: 'superseded' } },
  );

  await ExamPolicy.updateOne(
    { _id: policyId, collegeId },
    {
      $set: {
        activeVersionId: published._id,
        status: 'active',
        updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      },
    },
  );

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicyVersion',
    entityId: String(published._id),
    entityName: `${policy.code} v${published.version}`,
    action: 'publish',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'draft', newValue: 'published' }],
    performedBy: actor.userName,
  });

  return published;
}

export async function archiveExamPolicy(
  collegeId: string,
  policyId: string,
  actor: { userId?: string; userName: string },
) {
  if (!Types.ObjectId.isValid(policyId)) throw new AppError(400, 'Invalid policy identifier');
  const policy = await ExamPolicy.findOne({ _id: policyId, collegeId });
  if (!policy) throw new AppError(404, 'Examination policy not found');
  if (policy.status === 'retired') throw new AppError(409, 'Policy is already retired');

  const activeSession = await ExamSession.exists({
    collegeId,
    examPolicyId: policyId,
    status: { $in: ['registration_open', 'registration_closed', 'active'] },
  });
  if (activeSession) {
    throw new AppError(409, 'Cannot archive policy while an open or active examination session uses it');
  }

  const prev = policy.status;
  policy.status = 'retired';
  if (actor.userId) policy.updatedBy = new Types.ObjectId(actor.userId);
  await policy.save();

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicy',
    entityId: String(policy._id),
    entityName: `${policy.code} — ${policy.name}`,
    action: 'archive',
    changes: [{ field: 'status', displayName: 'Status', oldValue: prev, newValue: 'retired' }],
    performedBy: actor.userName,
  });

  return policy;
}

export async function deleteExamPolicy(
  collegeId: string,
  policyId: string,
  actor: { userId?: string; userName: string },
) {
  if (!Types.ObjectId.isValid(policyId)) throw new AppError(400, 'Invalid policy identifier');
  const policy = await ExamPolicy.findOne({ _id: policyId, collegeId });
  if (!policy) throw new AppError(404, 'Examination policy not found');

  const hasPublished = await ExamPolicyVersion.exists({
    collegeId,
    policyId,
    status: { $in: ['published', 'superseded'] },
  });
  const usedBySession = await ExamSession.exists({ collegeId, examPolicyId: policyId });
  if (hasPublished || usedBySession) {
    throw new AppError(409, 'Published or session-referenced policies cannot be deleted; archive the policy instead');
  }

  await ExamPolicyVersion.deleteMany({ collegeId, policyId });
  await ExamPolicy.deleteOne({ _id: policyId, collegeId });

  await createAuditLog({
    collegeId,
    entityType: 'ExamPolicy',
    entityId: String(policy._id),
    entityName: `${policy.code} — ${policy.name}`,
    action: 'delete',
    changes: [],
    performedBy: actor.userName,
  });

  return { deleted: true };
}
