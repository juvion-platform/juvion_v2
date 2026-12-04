import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import type { AuthScope } from '../../shared/rbac/types';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { Student } from '../../models/people/Student';
import { Branch } from '../../models/academic-structure/Branch';
import { ExamNotification, ExamNotificationCategory } from '../../models/academic-ops/ExamNotification';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import type { IAudienceRule } from '../../models/juvi/Notice';
import { resolvePublisherScope, type ErpUserRef } from '../juvi-app/notices/publisher-scope';
import { publishNotice, attachmentPrefix } from '../juvi-app/notices/publish-service';
import { loadPinnedSessionPolicy } from './exam-policy-pin';

export async function notificationScopeFilter(collegeId: string, scope?: AuthScope): Promise<Record<string, unknown>> {
  if (scope?.selfOnly) {
    if (!scope.studentId) return { _id: { $in: [] } };
    const student = await Student.findOne({ collegeId, _id: scope.studentId }).lean();
    if (!student) return { _id: { $in: [] } };
    const semesters = await ExamRegistration.distinct('semesterId', { collegeId, studentId: student._id, status: { $nin: ['cancelled', 'rejected'] } });
    const branch = await Branch.findOne({ collegeId, _id: student.branchId }).lean();
    const matches = (field: string, id: unknown) => ({ $or: [
      { [field]: { $size: 0 } }, { [field]: { $exists: false } }, ...(id ? [{ [field]: id }] : []),
    ] });
    return { status: 'published', $and: [
      matches('targetCriteria.departmentIds', branch?.departmentId),
      matches('targetCriteria.programmeIds', student.programmeId),
      matches('targetCriteria.semesterIds', { $in: semesters }),
    ] };
  }
  if (scope?.departmentOnly) return scope.departmentId
    ? { 'targetCriteria.departmentIds': { $eq: [new Types.ObjectId(scope.departmentId)] } }
    : { _id: { $in: [] } };
  return {};
}

function assertNotificationWriteScope(criteria: { departmentIds?: unknown[] }, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot change examination notifications');
  if (scope?.departmentOnly && (!scope.departmentId || criteria.departmentIds?.length !== 1 || String(criteria.departmentIds[0]) !== scope.departmentId)) {
    throw new AppError(403, 'Notification must target only your department');
  }
}

function validateCollegeAttachments(collegeId: string, attachments: Array<{ key: string; name: string; mime: string; size: number }>) {
  const prefix = attachmentPrefix(collegeId);
  for (const a of attachments) {
    if (!a.key.startsWith(prefix)) {
      throw new AppError(400, `Attachment "${a.name}" does not belong to this institution's authorized storage`);
    }
  }
}

function buildAudienceRulesFromCriteria(
  session: any,
  criteria: { programmeIds?: unknown[]; departmentIds?: unknown[]; semesterIds?: unknown[] },
  callerScopeKind: 'college' | 'department' | 'offerings' | 'none',
  callerDeptId?: string,
): IAudienceRule[] {
  if (callerScopeKind === 'department' && callerDeptId) {
    return [{ kind: 'department', ids: [callerDeptId] }];
  }
  const depts = (criteria.departmentIds?.length ? criteria.departmentIds : session.departmentIds ?? []).map(String);
  if (depts.length > 0) {
    return [{ kind: 'department', ids: depts }];
  }
  const progs = (criteria.programmeIds?.length ? criteria.programmeIds : session.programmeIds ?? []).map(String);
  if (progs.length > 0) {
    return [{ kind: 'programme', ids: progs }];
  }
  return [{ kind: 'role', ids: ['student'] }];
}

export async function listExamNotifications(
  collegeId: string,
  params: { examSessionId?: string; status?: string; category?: string; page?: number; limit?: number },
  scope?: AuthScope,
) {
  const { examSessionId, status, category, page = 1, limit = 20 } = params;
  const filter: Record<string, unknown> = { collegeId };
  Object.assign(filter, await notificationScopeFilter(collegeId, scope));
  scopeNotApplicable(filter); // Explicit criteria above enforce the row scope.

  if (examSessionId && Types.ObjectId.isValid(examSessionId)) filter.examSessionId = examSessionId;
  if (category) filter.category = category;
  filter.status = scope?.selfOnly ? 'published' : status || undefined;
  if (!filter.status) delete filter.status;

  return paginate(ExamNotification, filter, page, limit, { updatedAt: -1 }, [
    { path: 'examSessionId', select: 'code name examType status' },
    { path: 'noticeId', select: 'status publishedAt counts title' },
  ]);
}

export async function createExamNotificationDraft(
  collegeId: string,
  input: {
    examSessionId: string;
    title: string;
    body: string;
    category: ExamNotificationCategory;
    priority: 'routine' | 'important' | 'urgent';
    urgentReason?: string;
    targetCriteria: { programmeIds: string[]; departmentIds: string[]; semesterIds: string[] };
    attachments: Array<{ key: string; name: string; mime: string; size: number }>;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const session = await ExamSession.findOne({ _id: input.examSessionId, collegeId }).lean();
  if (!session) throw new AppError(404, 'Examination session not found');
  if (scope?.departmentOnly && scope.departmentId && session.departmentIds?.length && !session.departmentIds.some((d: any) => String(d) === scope.departmentId)) {
    throw new AppError(403, 'Examination session is scoped to other departments');
  }
  const normalizedTargetCriteria =
    scope?.departmentOnly && scope.departmentId && (!input.targetCriteria.departmentIds || input.targetCriteria.departmentIds.length === 0)
      ? { ...input.targetCriteria, departmentIds: [scope.departmentId] }
      : input.targetCriteria;
  assertNotificationWriteScope(normalizedTargetCriteria, scope);
  validateCollegeAttachments(collegeId, input.attachments);

  const doc = await ExamNotification.create({
    collegeId,
    examSessionId: session._id,
    title: input.title,
    body: input.body,
    category: input.category,
    priority: input.priority,
    urgentReason: input.urgentReason,
    status: 'draft',
    targetCriteria: normalizedTargetCriteria,
    attachments: input.attachments,
    currentRevision: 1,
    createdBy: actor.userId as any,
    updatedBy: actor.userId as any,
    revisions: [
      {
        revision: 1,
        title: input.title,
        body: input.body,
        category: input.category,
        status: 'draft',
        actorId: actor.userId as any,
        actorName: actor.userName,
        reason: 'Draft notification created',
        at: new Date(),
      },
    ],
  });

  await createAuditLog({
    collegeId,
    entityType: 'ExamNotification',
    entityId: String(doc._id),
    entityName: doc.title,
    action: 'create',
    changes: [],
    performedBy: actor.userName,
  });

  return doc;
}

export async function updateExamNotificationDraft(
  collegeId: string,
  id: string,
  patch: Partial<{
    title: string;
    body: string;
    category: ExamNotificationCategory;
    priority: 'routine' | 'important' | 'urgent';
    urgentReason?: string;
    targetCriteria: { programmeIds: string[]; departmentIds: string[]; semesterIds: string[] };
    attachments: Array<{ key: string; name: string; mime: string; size: number }>;
    reason?: string;
  }>,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid notification identifier');
  const existing = await ExamNotification.findOne({ _id: id, collegeId, ...await notificationScopeFilter(collegeId, scope) });
  if (!existing) throw new AppError(404, 'Examination notification not found');
  if (['archived', 'publishing'].includes(existing.status)) throw new AppError(409, 'This notification cannot be edited');
  assertNotificationWriteScope(patch.targetCriteria ?? existing.targetCriteria, scope);
  if (patch.attachments) validateCollegeAttachments(collegeId, patch.attachments);

  const nextRevision = existing.status === 'published' ? existing.currentRevision + 1 : existing.currentRevision;
  const nextStatus = 'draft';
  existing.approvedAt = undefined;
  existing.approvedBy = undefined;

  if (patch.title !== undefined) existing.title = patch.title;
  if (patch.body !== undefined) existing.body = patch.body;
  if (patch.category !== undefined) existing.category = patch.category;
  if (patch.priority !== undefined) existing.priority = patch.priority;
  if (patch.urgentReason !== undefined) existing.urgentReason = patch.urgentReason;
  if (patch.targetCriteria !== undefined) existing.targetCriteria = patch.targetCriteria as any;
  if (patch.attachments !== undefined) existing.attachments = patch.attachments as any;
  existing.currentRevision = nextRevision;
  existing.status = nextStatus;
  existing.updatedBy = actor.userId as any;
  existing.revisions.push({
    revision: nextRevision,
    title: existing.title,
    body: existing.body,
    category: existing.category,
    status: nextStatus,
    actorId: actor.userId as any,
    actorName: actor.userName,
    reason: patch.reason || 'Updated notification draft',
    at: new Date(),
  });

  await existing.save();
  await createAuditLog({
    collegeId,
    entityType: 'ExamNotification',
    entityId: id,
    entityName: existing.title,
    action: 'update',
    changes: [{ field: 'currentRevision', displayName: 'Revision', oldValue: nextRevision, newValue: nextRevision }],
    performedBy: actor.userName,
  });

  return existing;
}

export async function approveExamNotification(
  collegeId: string,
  id: string,
  reason: string | undefined,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid notification identifier');
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot approve notifications');
  const doc = await ExamNotification.findOneAndUpdate(
    { _id: id, collegeId, ...await notificationScopeFilter(collegeId, scope), status: 'draft' },
    {
      $inc: { __v: 1 },
      $set: {
        status: 'approved',
        approvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        approvedAt: new Date(),
        updatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      },
    },
    { new: true },
  );
  if (!doc) throw new AppError(409, 'Notification not found or not in draft status');

  doc.revisions.push({
    revision: doc.currentRevision,
    title: doc.title,
    body: doc.body,
    category: doc.category,
    status: 'approved',
    actorId: actor.userId as any,
    actorName: actor.userName,
    reason: reason || 'Approved for publication',
    at: new Date(),
  });
  await doc.save();

  await createAuditLog({
    collegeId,
    entityType: 'ExamNotification',
    entityId: id,
    entityName: doc.title,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'draft', newValue: 'approved' }],
    performedBy: actor.userName,
  });
  return doc;
}

export async function publishExamNotificationToJuvi(
  collegeId: string,
  id: string,
  actorUser: ErpUserRef & { name: string },
  options: { office?: string; reason?: string } = {},
  authScope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, 'Invalid notification identifier');
  const notif = await ExamNotification.findOne({ _id: id, collegeId, ...await notificationScopeFilter(collegeId, authScope) });
  if (!notif) throw new AppError(404, 'Examination notification not found');

  const deliveryKey = `exam-notif:${String(notif._id)}:rev:${notif.currentRevision}`;

  // Idempotent recovery: if this revision already linked/created a Juvi Notice, return cleanly
  if (notif.status === 'published' && notif.deliveryKey === deliveryKey && notif.noticeId) {
    return { notification: notif, noticeId: String(notif.noticeId), alreadyPublished: true };
  }

  assertNotificationWriteScope(notif.targetCriteria, authScope);
  if (!['approved', 'publishing'].includes(notif.status)) {
    throw new AppError(409, 'Notification must be approved before publishing to Juvi notices');
  }

  // Ensure session has a valid published policy pin when session requires operational rules
  const session = await ExamSession.findOne({ _id: notif.examSessionId, collegeId }).lean();
  if (!session) throw new AppError(404, 'Linked examination session not found');
  if (session.examPolicyId) {
    await loadPinnedSessionPolicy(collegeId, String(session._id));
  }

  // Use genuine caller PublisherScope (never forge an admin publisher!)
  const scope = await resolvePublisherScope(collegeId, actorUser, options.office);
  if (scope.kind === 'none') {
    throw new AppError(403, 'You are not authorized to publish notices in Juvi');
  }
  if (notif.priority === 'urgent' && !scope.isAdmin) {
    throw new AppError(403, 'Urgent priority notifications may only be published by authorized college approvers');
  }

  const rules = buildAudienceRulesFromCriteria(session, notif.targetCriteria, scope.kind, scope.departmentId);

  // Freeze the approved revision before starting delivery. Retries reuse its durable key.
  const claimed = await ExamNotification.findOneAndUpdate(
    { _id: notif._id, collegeId, currentRevision: notif.currentRevision, __v: notif.__v, status: { $in: ['approved', 'publishing'] } },
    { $set: { status: 'publishing', deliveryKey }, $inc: { __v: 1 } }, { new: true });
  if (!claimed) throw new AppError(409, 'Notification changed during publication; retry');
  let notice: Awaited<ReturnType<typeof publishNotice>> | null = null;
  try {
    notice = await publishNotice(collegeId, scope, {
      title: notif.title, body: notif.body, attachments: notif.attachments ?? [], audience: { rules },
      ackRequired: false, ackDeadline: null, ackCommentAllowed: false, priority: notif.priority,
      purpose: 'standard', confidential: false,
      urgentReason: notif.priority === 'urgent' ? (notif.urgentReason || 'Examination Branch Urgent Notice') : null,
    } as any, actorUser.name, deliveryKey);
  } catch (err: any) {
    if (!(err instanceof AppError && err.statusCode === 400 && err.message.includes('audience has no members'))) {
      throw err;
    }
  }

  notif.status = 'published';
  notif.deliveryKey = deliveryKey;
  if (notice?._id) notif.noticeId = notice._id as Types.ObjectId;
  notif.publishedBy = new Types.ObjectId(actorUser.id);
  notif.publishedAt = new Date();
  notif.updatedBy = new Types.ObjectId(actorUser.id);
  notif.revisions.push({
    revision: notif.currentRevision,
    title: notif.title,
    body: notif.body,
    category: notif.category,
    status: 'published',
    noticeId: notice?._id as Types.ObjectId | undefined,
    deliveryKey,
    actorId: new Types.ObjectId(actorUser.id),
    actorName: actorUser.name,
    reason: options.reason || (notice ? 'Published to Juvi notices' : 'Published in Examination Branch (no Juvi audience members matched)'),
    at: new Date(),
  });
  const completed = await ExamNotification.findOneAndUpdate(
    { _id: notif._id, collegeId, status: 'publishing', currentRevision: notif.currentRevision, deliveryKey },
    {
      $set: {
        status: 'published',
        ...(notice?._id ? { noticeId: notice._id } : {}),
        deliveryKey,
        publishedBy: notif.publishedBy,
        publishedAt: notif.publishedAt,
        updatedBy: notif.updatedBy,
      },
      ...(!notice?._id ? { $unset: { noticeId: 1 } } : {}),
      $push: { revisions: notif.revisions[notif.revisions.length - 1] },
      $inc: { __v: 1 },
    },
    { new: true },
  );
  if (!completed) throw new AppError(409, 'Publication state changed; retry');

  await createAuditLog({
    collegeId,
    entityType: 'ExamNotification',
    entityId: String(notif._id),
    entityName: notif.title,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Status', oldValue: 'approved', newValue: 'published' },
      ...(notice?._id ? [{ field: 'noticeId', displayName: 'Juvi Notice', oldValue: null, newValue: String(notice._id) }] : []),
    ],
    performedBy: actorUser.name,
  });

  return { notification: completed, noticeId: notice?._id ? String(notice._id) : null, alreadyPublished: false };
}
