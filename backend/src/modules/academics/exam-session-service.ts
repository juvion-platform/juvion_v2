import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog, AuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import {
  ExamSession,
  IExamSession,
  ExamSessionStatus,
  ALLOWED_SESSION_TRANSITIONS,
} from '../../models/academic-ops/ExamSession';
import { ExamPolicy, ExamPolicyVersion } from '../../models/academic-ops/ExamPolicy';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { Backlog } from '../../models/academic-ops/Backlog';
import { RevaluationRequest } from '../../models/academic-ops/RevaluationRequest';
import { CondonationRequest } from '../../models/academic-ops/CondonationRequest';
import { ExamNotification } from '../../models/academic-ops/ExamNotification';
import { ExamAttendance } from '../../models/academic-ops/ExamAttendance';
import { ExamBooklet } from '../../models/academic-ops/ExamBooklet';
import { Invoice } from '../../models/finance/Invoice';
import { AcademicYear } from '../../models/academic-structure/AcademicYear';
import { Semester } from '../../models/academic-structure/Semester';
import { Programme } from '../../models/academic-structure/Programme';
import { Department } from '../../models/academic-structure/Department';
import { Regulation } from '../../models/academic-structure/Regulation';
import { assertCollegeRef, assertCollegeRefs, escapeRegex } from './exam-refs';
import { checkPolicySessionCompatibility } from './exam-policy-service';

function deptStrings(scope?: AuthScope): string[] {
  return scope?.departmentId ? [String(scope.departmentId)] : [];
}

function assertSessionReadableByScope(session: { departmentIds?: Types.ObjectId[] }, scope?: AuthScope) {
  if (!scope?.departmentOnly) return;
  const depts = session.departmentIds ?? [];
  if (depts.length === 0) return; // college-wide session is visible read-only to HODs
  const allowed = new Set(deptStrings(scope));
  if (!depts.some((d) => allowed.has(String(d)))) {
    throw new AppError(403, 'Session belongs to a different department');
  }
}

function enforceSessionWriteScope(
  requestedDeptIds: Array<string | Types.ObjectId> | undefined,
  scope?: AuthScope,
): Array<string | Types.ObjectId> | undefined {
  if (!scope?.departmentOnly) return requestedDeptIds;
  const allowed = deptStrings(scope);
  if (allowed.length === 0) {
    throw new AppError(403, 'Department scope has no assigned departments');
  }
  if (!requestedDeptIds || requestedDeptIds.length === 0) {
    return allowed;
  }
  const allowedSet = new Set(allowed);
  if (!requestedDeptIds.every((id) => allowedSet.has(String(id)))) {
    throw new AppError(403, 'Cannot assign session to an outside department');
  }
  return requestedDeptIds;
}

function assertExistingSessionWritable(session: { departmentIds?: Types.ObjectId[] }, scope?: AuthScope) {
  if (!scope?.departmentOnly) return;
  const depts = session.departmentIds ?? [];
  const allowed = new Set(deptStrings(scope));
  if (depts.length === 0 || !depts.every((d) => allowed.has(String(d)))) {
    throw new AppError(403, 'Only sessions scoped exclusively to your department can be modified');
  }
}

async function validateSessionReferences(collegeId: string, data: Partial<IExamSession>) {
  await Promise.all([
    assertCollegeRef(AcademicYear, collegeId, data.academicYearId, 'academicYearId'),
    assertCollegeRefs(Semester, collegeId, data.semesterIds, 'semesterIds'),
    assertCollegeRefs(Programme, collegeId, data.programmeIds, 'programmeIds'),
    assertCollegeRefs(Department, collegeId, data.departmentIds, 'departmentIds'),
    assertCollegeRef(Regulation, collegeId, data.regulationId, 'regulationId'),
    assertCollegeRef(ExamPolicy, collegeId, data.examPolicyId, 'examPolicyId'),
  ]);

  if (data.academicYearId && Array.isArray(data.semesterIds) && data.semesterIds.length > 0) {
    const sems = await Semester.find({ _id: { $in: data.semesterIds }, collegeId })
      .select('academicYearId number')
      .lean();
    const mismatch = sems.find((s) => String(s.academicYearId) !== String(data.academicYearId));
    if (mismatch) {
      throw new AppError(400, `Semester ${mismatch.number} does not belong to the selected academic year`);
    }
  }

  if (data.examPolicyId) {
    const policy = await ExamPolicy.findOne({ _id: data.examPolicyId, collegeId })
      .select('status examType regulationId programmeId departmentId activeVersionId')
      .lean();
    if (!policy) {
      throw new AppError(400, 'Referenced exam policy does not exist');
    }

    let versionDoc: any = null;
    if (data.examPolicyVersion) {
      versionDoc = await ExamPolicyVersion.findOne({
        collegeId,
        policyId: data.examPolicyId,
        version: data.examPolicyVersion,
      })
        .select('allowSupplementary allowImprovement version')
        .lean();
      if (!versionDoc) {
        throw new AppError(400, `Exam policy version v${data.examPolicyVersion} does not exist for selected policy`);
      }
    } else if (policy.activeVersionId) {
      versionDoc = await ExamPolicyVersion.findOne({ _id: policy.activeVersionId, collegeId })
        .select('allowSupplementary allowImprovement version')
        .lean();
    } else {
      versionDoc = await ExamPolicyVersion.findOne({ collegeId, policyId: data.examPolicyId })
        .sort({ version: -1 })
        .select('allowSupplementary allowImprovement version')
        .lean();
    }

    const incompatMsg = checkPolicySessionCompatibility(policy, versionDoc, {
      examType: data.examType,
      regulationId: data.regulationId,
      programmeIds: data.programmeIds as any[],
      departmentIds: data.departmentIds as any[],
    });
    if (incompatMsg) {
      throw new AppError(400, incompatMsg);
    }
  }
}

export interface ListSessionsParams {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  examType?: string;
  academicYearId?: string;
  semesterId?: string;
  programmeId?: string;
  departmentId?: string;
  regulationId?: string;
}

export async function listExamSessions(collegeId: string, params: ListSessionsParams, scope?: AuthScope) {
  const { page = 1, limit = 20, search, status, examType, academicYearId, semesterId, programmeId, departmentId, regulationId } = params;
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter); // explicit HOD departmentIds scope applied immediately below

  if (status) filter.status = status;
  if (examType) filter.examType = examType;
  if (academicYearId && Types.ObjectId.isValid(academicYearId)) filter.academicYearId = academicYearId;
  if (semesterId && Types.ObjectId.isValid(semesterId)) filter.semesterIds = semesterId;
  if (programmeId && Types.ObjectId.isValid(programmeId)) filter.programmeIds = programmeId;
  if (regulationId && Types.ObjectId.isValid(regulationId)) filter.regulationId = regulationId;

  if (scope?.departmentOnly) {
    const allowed = deptStrings(scope);
    if (departmentId) {
      if (!Types.ObjectId.isValid(departmentId) || !allowed.includes(departmentId)) {
        return { items: [], total: 0, page, pages: 1 };
      }
      filter.departmentIds = departmentId;
    } else {
      filter.$or = [{ departmentIds: { $size: 0 } }, { departmentIds: { $in: allowed } }];
    }
  } else if (departmentId && Types.ObjectId.isValid(departmentId)) {
    filter.departmentIds = departmentId;
  }

  if (search?.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), 'i');
    const searchClause = [{ code: rx }, { name: rx }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or }, { $or: searchClause }];
      delete filter.$or;
    } else {
      filter.$or = searchClause;
    }
  }

  const res = await paginate(ExamSession, filter, page, limit, { examStartDate: -1, createdAt: -1 }, [
    { path: 'academicYearId', select: 'code label' },
    { path: 'semesterIds', select: 'number year status' },
    { path: 'programmeIds', select: 'code name' },
    { path: 'departmentIds', select: 'code name' },
    { path: 'regulationId', select: 'code name' },
    { path: 'examPolicyId', select: 'code name latestVersion activeVersionId status' },
  ]);

  const sessionIds = res.items.map((s: any) => s._id);
  const [regCounts, schedCounts] = sessionIds.length
    ? await Promise.all([
        ExamRegistration.aggregate([
          { $match: { collegeId: new Types.ObjectId(collegeId), examSessionId: { $in: sessionIds } } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
        ExamSchedule.aggregate([
          { $match: { collegeId: new Types.ObjectId(collegeId), examSessionId: { $in: sessionIds } } },
          { $group: { _id: '$examSessionId', count: { $sum: 1 } } },
        ]),
      ])
    : [[], []];

  const regMap = new Map<string, number>(regCounts.map((r: any) => [String(r._id), r.count]));
  const schedMap = new Map<string, number>(schedCounts.map((r: any) => [String(r._id), r.count]));

  return {
    ...res,
    items: res.items.map((item: any) => {
      const obj = typeof item.toObject === 'function' ? item.toObject() : item;
      const idStr = String(obj._id);
      return {
        ...obj,
        registrationCount: regMap.get(idStr) ?? 0,
        scheduleCount: schedMap.get(idStr) ?? 0,
      };
    }),
  };
}

export async function getExamSession(collegeId: string, id: string, scope?: AuthScope) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid exam session identifier');
  const doc = await ExamSession.findOne({ _id: id, collegeId })
    .populate('academicYearId', 'code label')
    .populate('semesterIds', 'number year status')
    .populate('programmeIds', 'code name')
    .populate('departmentIds', 'code name')
    .populate('regulationId', 'code name')
    .populate('examPolicyId', 'code name latestVersion activeVersionId status');
  if (!doc) throw new AppError(404, 'Examination session not found');
  assertSessionReadableByScope(doc, scope);

  const [registrationCount, scheduleCount, hallTicketCount, resultCount] = await Promise.all([
    ExamRegistration.countDocuments({ collegeId, examSessionId: id }),
    ExamSchedule.countDocuments({ collegeId, examSessionId: id }),
    HallTicket.countDocuments({ collegeId, examSessionId: id }),
    SemesterResult.countDocuments({ collegeId, examSessionId: id }),
  ]);

  return {
    ...doc.toObject(),
    counts: { registrationCount, scheduleCount, hallTicketCount, resultCount },
  };
}

export async function getExamSessionHistory(collegeId: string, id: string, scope?: AuthScope) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid exam session identifier');
  const doc = await ExamSession.findOne({ _id: id, collegeId }).select('departmentIds').lean();
  if (!doc) throw new AppError(404, 'Examination session not found');
  assertSessionReadableByScope(doc, scope);
  const items = await AuditLog.find({ collegeId, entityType: 'ExamSession', entityId: id })
    .sort({ timestamp: -1 })
    .limit(50)
    .lean();
  return { items };
}

export async function createExamSession(
  collegeId: string,
  rawData: Partial<IExamSession>,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const data = { ...rawData };
  const scopedDepts = enforceSessionWriteScope(data.departmentIds as any, scope);
  if (scopedDepts) data.departmentIds = scopedDepts.map((id) => new Types.ObjectId(String(id)));

  await validateSessionReferences(collegeId, data);

  // If a policy is chosen without an explicit version, bind the policy's published version (or v1 if active)
  if (data.examPolicyId && !data.examPolicyVersion) {
    const policy = await ExamPolicy.findOne({ _id: data.examPolicyId, collegeId }).select('activeVersionId latestVersion').lean();
    if (policy?.activeVersionId) {
      const activeVer = await ExamPolicyVersion.findOne({ _id: policy.activeVersionId, collegeId }).select('version').lean();
      if (activeVer) data.examPolicyVersion = activeVer.version;
    }
  }

  try {
    const doc = await ExamSession.create({
      ...data,
      collegeId,
      status: 'draft',
      createdBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    });
    await createAuditLog({
      collegeId,
      entityType: 'ExamSession',
      entityId: String(doc._id),
      entityName: `${doc.code} — ${doc.name}`,
      action: 'create',
      changes: [{ field: 'status', displayName: 'Status', oldValue: null, newValue: 'draft' }],
      performedBy: actor.userName,
    });
    return doc;
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, 'An examination session with this code already exists in this institution');
    }
    throw err;
  }
}

export async function updateExamSession(
  collegeId: string,
  id: string,
  rawData: Partial<IExamSession>,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid exam session identifier');
  const existing = await ExamSession.findOne({ _id: id, collegeId });
  if (!existing) throw new AppError(404, 'Examination session not found');
  assertExistingSessionWritable(existing, scope);

  if (existing.status !== 'draft') {
    throw new AppError(409, `Only draft sessions can be edited directly (current status: ${existing.status})`);
  }

  const data = { ...rawData };
  if (scope?.departmentOnly && data.departmentIds !== undefined) {
    const scopedDepts = enforceSessionWriteScope(data.departmentIds as any, scope);
    if (scopedDepts) data.departmentIds = scopedDepts.map((d) => new Types.ObjectId(String(d)));
  }

  const mergedDates = {
    registrationOpenAt: data.registrationOpenAt ?? existing.registrationOpenAt,
    registrationCloseAt: data.registrationCloseAt ?? existing.registrationCloseAt,
    lateRegistrationCloseAt: data.lateRegistrationCloseAt ?? existing.lateRegistrationCloseAt,
    examStartDate: data.examStartDate ?? existing.examStartDate,
    examEndDate: data.examEndDate ?? existing.examEndDate,
  };
  if (mergedDates.registrationCloseAt < mergedDates.registrationOpenAt) {
    throw new AppError(400, 'Registration closing date must be on or after opening date');
  }
  if (mergedDates.lateRegistrationCloseAt && mergedDates.lateRegistrationCloseAt < mergedDates.registrationCloseAt) {
    throw new AppError(400, 'Late registration deadline must be on or after registration close date');
  }
  if (mergedDates.examEndDate < mergedDates.examStartDate) {
    throw new AppError(400, 'Examination end date must be on or after start date');
  }
  if (mergedDates.registrationCloseAt > mergedDates.examEndDate) {
    throw new AppError(400, 'Registration cannot close after examinations end');
  }

  await validateSessionReferences(collegeId, {
    examType: data.examType ?? existing.examType,
    academicYearId: data.academicYearId ?? existing.academicYearId,
    semesterIds: data.semesterIds ?? existing.semesterIds,
    programmeIds: data.programmeIds ?? existing.programmeIds,
    departmentIds: data.departmentIds ?? existing.departmentIds,
    regulationId: data.regulationId !== undefined ? data.regulationId : existing.regulationId,
    examPolicyId: data.examPolicyId !== undefined ? data.examPolicyId : existing.examPolicyId,
    examPolicyVersion:
      data.examPolicyVersion !== undefined
        ? data.examPolicyVersion
        : data.examPolicyId && String(data.examPolicyId) !== String(existing.examPolicyId ?? '')
          ? undefined
          : existing.examPolicyVersion,
  });

  if (
    data.examPolicyId &&
    String(data.examPolicyId) !== String(existing.examPolicyId ?? '') &&
    data.examPolicyVersion === undefined
  ) {
    const policy = await ExamPolicy.findOne({ _id: data.examPolicyId, collegeId }).select('activeVersionId').lean();
    if (policy?.activeVersionId) {
      const activeVer = await ExamPolicyVersion.findOne({ _id: policy.activeVersionId, collegeId }).select('version').lean();
      if (activeVer) data.examPolicyVersion = activeVer.version;
    } else {
      data.examPolicyVersion = undefined;
    }
  }

  try {
    const updated = await ExamSession.findOneAndUpdate(
      { _id: id, collegeId, status: 'draft' },
      { ...data, updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined },
      { new: true, runValidators: true },
    );
    if (!updated) throw new AppError(409, 'Session status changed concurrently; reload and retry');
    await createAuditLog({
      collegeId,
      entityType: 'ExamSession',
      entityId: String(updated._id),
      entityName: `${updated.code} — ${updated.name}`,
      action: 'update',
      changes: [],
      performedBy: actor.userName,
    });
    return updated;
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, 'An examination session with this code already exists in this institution');
    }
    throw err;
  }
}

export async function transitionExamSession(
  collegeId: string,
  id: string,
  targetStatus: ExamSessionStatus,
  reason: string | undefined,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid exam session identifier');
  const existing = await ExamSession.findOne({ _id: id, collegeId });
  if (!existing) throw new AppError(404, 'Examination session not found');
  assertExistingSessionWritable(existing, scope);

  const currentStatus = existing.status as ExamSessionStatus;
  const allowedTargets = ALLOWED_SESSION_TRANSITIONS[currentStatus] ?? [];
  if (!allowedTargets.includes(targetStatus)) {
    throw new AppError(409, `Cannot transition session from "${currentStatus}" to "${targetStatus}"`);
  }

  if (targetStatus === 'draft' && currentStatus === 'registration_open') {
    const [hasRegs, hasScheds, hasInv, hasNotif] = await Promise.all([
      ExamRegistration.exists({ collegeId, examSessionId: id }),
      ExamSchedule.exists({ collegeId, examSessionId: id }),
      Invoice.exists({ collegeId, examSessionId: id }),
      ExamNotification.exists({ collegeId, examSessionId: id }),
    ]);
    if (hasRegs || hasScheds || hasInv || hasNotif) {
      throw new AppError(
        409,
        'Cannot reopen session to draft after registrations, schedules, invoices, or notifications exist',
      );
    }
  }

  if (targetStatus === 'completed') {
    const [activeScheds, finalizedAtts, unreconciledBooklets] = await Promise.all([
      ExamSchedule.find({
        collegeId,
        examSessionId: id,
        status: { $in: ['approved', 'scheduled', 'conducted'] },
      })
        .select('_id')
        .lean(),
      ExamAttendance.find({ collegeId, examSessionId: id, finalized: true }).select('examScheduleId').lean(),
      ExamBooklet.countDocuments({ collegeId, examSessionId: id, reconciled: false }),
    ]);
    const finalizedSet = new Set(finalizedAtts.map((a) => String(a.examScheduleId)));
    const pendingAttCount = activeScheds.filter((s) => !finalizedSet.has(String(s._id))).length;
    if (pendingAttCount > 0 || unreconciledBooklets > 0) {
      throw new AppError(
        409,
        `Cannot complete examination session: ${pendingAttCount} exam schedule(s) lack finalized attendance and ${unreconciledBooklets} booklet bundle(s) remain unreconciled`,
      );
    }
  }

  let pinnedVersion = existing.examPolicyVersion;
  if (targetStatus !== 'archived' && targetStatus !== 'draft') {
    if (!existing.examPolicyId) {
      throw new AppError(409, 'Assign and publish an Examination Policy before opening this session');
    }
    if (!pinnedVersion) {
      const policy = await ExamPolicy.findOne({ _id: existing.examPolicyId, collegeId }).lean();
      if (!policy?.activeVersionId) {
        throw new AppError(409, 'Assigned examination policy has no published version; publish the policy first');
      }
      const activeVer = await ExamPolicyVersion.findOne({ _id: policy.activeVersionId, collegeId }).lean();
      if (!activeVer || activeVer.status !== 'published') {
        throw new AppError(409, 'Active policy version not found or not published');
      }
      pinnedVersion = activeVer.version;
    } else {
      const pinnedDoc = await ExamPolicyVersion.findOne({
        collegeId,
        policyId: existing.examPolicyId,
        version: pinnedVersion,
      }).lean();
      if (!pinnedDoc || !['published', 'superseded'].includes(pinnedDoc.status)) {
        throw new AppError(409, 'Pinned policy version must be published before opening this session');
      }
    }
  }

  const updated = await ExamSession.findOneAndUpdate(
    { _id: id, collegeId, status: currentStatus },
    {
      $set: {
        status: targetStatus,
        ...(pinnedVersion ? { examPolicyVersion: pinnedVersion } : {}),
        updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Session status changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'ExamSession',
    entityId: String(updated._id),
    entityName: `${updated.code} — ${updated.name}`,
    action: targetStatus === 'archived' ? 'archive' : targetStatus === 'registration_open' ? 'publish' : 'update',
    changes: [
      { field: 'status', displayName: 'Lifecycle Status', oldValue: currentStatus, newValue: targetStatus },
      ...(reason ? [{ field: 'reason', displayName: 'Transition Reason', oldValue: null, newValue: reason }] : []),
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function deleteExamSession(
  collegeId: string,
  id: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid exam session identifier');
  const existing = await ExamSession.findOne({ _id: id, collegeId });
  if (!existing) throw new AppError(404, 'Examination session not found');
  assertExistingSessionWritable(existing, scope);

  if (existing.status !== 'draft') {
    throw new AppError(409, 'Only draft sessions can be deleted; archive completed or active sessions instead');
  }

  const depChecks = await Promise.all([
    ExamSchedule.exists({ collegeId, examSessionId: id }),
    ExamRegistration.exists({ collegeId, examSessionId: id }),
    HallTicket.exists({ collegeId, examSessionId: id }),
    ExternalMark.exists({ collegeId, examSessionId: id }),
    GradeCard.exists({ collegeId, examSessionId: id }),
    SemesterResult.exists({ collegeId, examSessionId: id }),
    Backlog.exists({ collegeId, examSessionId: id }),
    RevaluationRequest.exists({ collegeId, examSessionId: id }),
    CondonationRequest.exists({ collegeId, examSessionId: id }),
  ]);
  if (depChecks.some(Boolean)) {
    throw new AppError(409, 'Cannot delete session with dependent examination records; archive it instead');
  }

  const delRes = await ExamSession.deleteOne({ _id: id, collegeId, status: 'draft' });
  if (delRes.deletedCount !== 1) {
    throw new AppError(409, 'Session status changed concurrently; reload and retry');
  }
  await createAuditLog({
    collegeId,
    entityType: 'ExamSession',
    entityId: String(existing._id),
    entityName: `${existing.code} — ${existing.name}`,
    action: 'delete',
    changes: [],
    performedBy: actor.userName,
  });

  return { deleted: true };
}
