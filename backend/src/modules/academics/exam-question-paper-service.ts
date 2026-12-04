import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { Course } from '../../models/academic-ops/Course';
import { QuestionPaperSchema } from '../../models/academic-ops/QuestionPaperSchema';
import { Evaluator } from '../../models/academic-ops/Evaluator';
import { Faculty } from '../../models/people/Faculty';
import { User } from '../../models/User';
import {
  QuestionPaper,
  type QuestionPaperStatus,
  type IQuestionPaper,
} from '../../models/academic-ops/QuestionPaper';
import {
  buildQuestionPaperStorageKey,
  deleteConfidentialQuestionPaper,
  readConfidentialQuestionPaper,
  storeConfidentialQuestionPaper,
  validateQuestionPaperFile,
} from '../../shared/storage/exam-storage';

export interface QpActor {
  userId?: string;
  userName: string;
  personId?: string;
  role?: string;
}

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
}

function assertValidOid(id: string, label: string): Types.ObjectId {
  if (!Types.ObjectId.isValid(id)) throw new AppError(400, `Invalid ${label}`);
  return new Types.ObjectId(id);
}

async function resolveEffectivePersonId(collegeId: string, actor: QpActor): Promise<string | undefined> {
  if (actor.personId && Types.ObjectId.isValid(actor.personId)) return actor.personId;
  if (actor.userId && Types.ObjectId.isValid(actor.userId)) {
    const usr = await User.findOne({ _id: actor.userId, collegeId }).select('personId').lean();
    if (usr?.personId) return String(usr.personId);
  }
  return undefined;
}

async function resolveActorFacultyIds(collegeId: string, actor: QpActor): Promise<string[]> {
  const pid = await resolveEffectivePersonId(collegeId, actor);
  if (!pid) return [];
  const facs = await Faculty.find({ collegeId, personId: pid }).select('_id').lean();
  return facs.map((f) => String(f._id));
}

async function resolveActorEvaluatorIds(collegeId: string, actor: QpActor): Promise<string[]> {
  const pid = await resolveEffectivePersonId(collegeId, actor);
  if (!pid) return [];
  const evals = await Evaluator.find({ collegeId, personId: pid, status: 'active' }).select('_id').lean();
  return evals.map((e) => String(e._id));
}

async function assertNotSelfSetter(collegeId: string, qp: IQuestionPaper, actor: QpActor, actionLabel: string) {
  if (actor.userId && qp.setterUserId && String(qp.setterUserId) === String(actor.userId)) {
    throw new AppError(403, `Maker-checker separation: setter cannot ${actionLabel} their own question paper`);
  }
  const [facIds, evalIds] = await Promise.all([
    resolveActorFacultyIds(collegeId, actor),
    resolveActorEvaluatorIds(collegeId, actor),
  ]);
  if (qp.setterFacultyId && facIds.includes(String(qp.setterFacultyId))) {
    throw new AppError(403, `Maker-checker separation: setter cannot ${actionLabel} their own question paper`);
  }
  if (qp.setterEvaluatorId && evalIds.includes(String(qp.setterEvaluatorId))) {
    throw new AppError(403, `Maker-checker separation: setter cannot ${actionLabel} their own question paper`);
  }
}

async function isAssignedSetterOrReviewer(collegeId: string, qp: IQuestionPaper, actor: QpActor): Promise<'setter' | 'reviewer' | null> {
  if (actor.userId) {
    if (qp.setterUserId && String(qp.setterUserId) === String(actor.userId)) return 'setter';
    if (
      (qp.scrutinyReviewerUserId && String(qp.scrutinyReviewerUserId) === String(actor.userId)) ||
      (qp.moderatorUserId && String(qp.moderatorUserId) === String(actor.userId))
    ) {
      return 'reviewer';
    }
  }
  const [facIds, evalIds] = await Promise.all([
    resolveActorFacultyIds(collegeId, actor),
    resolveActorEvaluatorIds(collegeId, actor),
  ]);
  if (
    (qp.setterFacultyId && facIds.includes(String(qp.setterFacultyId))) ||
    (qp.setterEvaluatorId && evalIds.includes(String(qp.setterEvaluatorId)))
  ) {
    return 'setter';
  }
  if (qp.scrutinyReviewerFacultyId && facIds.includes(String(qp.scrutinyReviewerFacultyId))) {
    return 'reviewer';
  }
  return null;
}

export async function listQuestionPapers(
  collegeId: string,
  filters: { examSessionId?: string; courseId?: string; status?: string },
) {
  const query: Record<string, unknown> = { collegeId };
  if (filters.examSessionId) query.examSessionId = assertValidOid(filters.examSessionId, 'examSessionId');
  if (filters.courseId) query.courseId = assertValidOid(filters.courseId, 'courseId');
  if (filters.status) query.status = filters.status;

  const items = await QuestionPaper.find(query)
    .populate('examSessionId', 'code name examType status')
    .populate('courseId', 'code name credits type')
    .populate('semesterId', 'name semesterNumber')
    .populate('questionPaperSchemaId', 'name totalMarks durationMinutes')
    .sort({ examSessionId: -1, courseId: 1, setCode: 1, version: -1 })
    .limit(500)
    .lean();

  return { items };
}

export async function listMyAssignedQuestionPapers(collegeId: string, actor: QpActor) {
  const [facIds, evalIds] = await Promise.all([
    resolveActorFacultyIds(collegeId, actor),
    resolveActorEvaluatorIds(collegeId, actor),
  ]);
  const orConditions: Record<string, unknown>[] = [];
  if (actor.userId && Types.ObjectId.isValid(actor.userId)) {
    const uid = new Types.ObjectId(actor.userId);
    orConditions.push({ setterUserId: uid }, { scrutinyReviewerUserId: uid }, { moderatorUserId: uid });
  }
  if (facIds.length > 0) {
    const oids = facIds.map((id) => new Types.ObjectId(id));
    orConditions.push({ setterFacultyId: { $in: oids } }, { scrutinyReviewerFacultyId: { $in: oids } });
  }
  if (evalIds.length > 0) {
    orConditions.push({ setterEvaluatorId: { $in: evalIds.map((id) => new Types.ObjectId(id)) } });
  }
  if (orConditions.length === 0) return { items: [] };

  const items = await QuestionPaper.find({ collegeId, $or: orConditions })
    .populate('examSessionId', 'code name examType status')
    .populate('courseId', 'code name credits type')
    .populate('semesterId', 'name semesterNumber')
    .populate('questionPaperSchemaId', 'name totalMarks durationMinutes')
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean();

  return { items };
}

export async function createQuestionPaperAssignment(
  collegeId: string,
  input: {
    examSessionId: string;
    courseId: string;
    semesterId?: string;
    questionPaperSchemaId?: string;
    title: string;
    setCode?: string;
    maxMarks?: number;
    durationMinutes?: number;
    setterEvaluatorId?: string;
    setterFacultyId?: string;
    setterUserId?: string;
    setterName?: string;
    scrutinyReviewerUserId?: string;
    scrutinyReviewerFacultyId?: string;
    scrutinyReviewerName?: string;
    confidentialNotes?: string;
  },
  actor: QpActor,
) {
  const sessionOid = assertValidOid(input.examSessionId, 'examSessionId');
  const courseOid = assertValidOid(input.courseId, 'courseId');
  const [session, course] = await Promise.all([
    ExamSession.findOne({ _id: sessionOid, collegeId }).lean(),
    Course.findOne({ _id: courseOid, collegeId }).lean(),
  ]);
  if (!session) throw new AppError(404, 'Examination session not found');
  if (!course) throw new AppError(404, 'Course not found');

  const semesterId = input.semesterId ? assertValidOid(input.semesterId, 'semesterId') : session.semesterIds?.[0];
  if (!semesterId) throw new AppError(400, 'semesterId is required when session has no default semester');

  let blueprintTotal = 100;
  let blueprintDuration = 180;
  let schemaOid: Types.ObjectId | undefined;
  if (input.questionPaperSchemaId) {
    schemaOid = assertValidOid(input.questionPaperSchemaId, 'questionPaperSchemaId');
    const bp = await QuestionPaperSchema.findOne({ _id: schemaOid, collegeId }).lean();
    if (!bp) throw new AppError(404, 'Question paper schema not found');
    blueprintTotal = bp.totalMarks;
    blueprintDuration = bp.durationMinutes;
  }

  let resolvedSetterName = input.setterName?.trim() || '';
  let setterEvaluatorOid: Types.ObjectId | undefined;
  let setterFacultyOid: Types.ObjectId | undefined;
  let setterUserOid: Types.ObjectId | undefined;

  if (input.setterEvaluatorId) {
    setterEvaluatorOid = assertValidOid(input.setterEvaluatorId, 'setterEvaluatorId');
    const ev = await Evaluator.findOne({ _id: setterEvaluatorOid, collegeId }).lean();
    if (!ev) throw new AppError(404, 'Setter evaluator not found');
    if (ev.status !== 'active') throw new AppError(409, 'Setter evaluator must be active');
    resolvedSetterName = resolvedSetterName || ev.name;
    if (ev.personId) {
      const linkedFac = await Faculty.findOne({ collegeId, personId: ev.personId }).select('_id').lean();
      if (linkedFac) setterFacultyOid = linkedFac._id as Types.ObjectId;
      const linkedUsr = await User.findOne({ collegeId, personId: ev.personId }).select('_id').lean();
      if (linkedUsr) setterUserOid = linkedUsr._id as Types.ObjectId;
    }
  }
  if (input.setterFacultyId) {
    setterFacultyOid = assertValidOid(input.setterFacultyId, 'setterFacultyId');
    const fac = await Faculty.findOne({ _id: setterFacultyOid, collegeId }).populate('personId', 'name').lean();
    if (!fac) throw new AppError(404, 'Setter faculty not found');
    resolvedSetterName = resolvedSetterName || (fac.personId as any)?.name || fac.employeeCode;
    if (!setterUserOid && fac.personId) {
      const linkedUsr = await User.findOne({ collegeId, personId: (fac.personId as any)._id ?? fac.personId }).select('_id').lean();
      if (linkedUsr) setterUserOid = linkedUsr._id as Types.ObjectId;
    }
  }
  if (input.setterUserId) {
    setterUserOid = assertValidOid(input.setterUserId, 'setterUserId');
    const usr = await User.findOne({ _id: setterUserOid, collegeId }).select('name').lean();
    if (!usr) throw new AppError(404, 'Setter user not found');
    resolvedSetterName = resolvedSetterName || usr.name;
  }
  if (!resolvedSetterName) {
    resolvedSetterName = actor.userName;
    if (actor.userId && Types.ObjectId.isValid(actor.userId)) setterUserOid = new Types.ObjectId(actor.userId);
  }

  let scrutinyUserOid: Types.ObjectId | undefined;
  let scrutinyFacOid: Types.ObjectId | undefined;
  let scrutinyName = input.scrutinyReviewerName?.trim();
  if (input.scrutinyReviewerUserId) {
    scrutinyUserOid = assertValidOid(input.scrutinyReviewerUserId, 'scrutinyReviewerUserId');
    const u = await User.findOne({ _id: scrutinyUserOid, collegeId }).select('name').lean();
    if (!u) throw new AppError(404, 'Scrutiny reviewer user not found');
    scrutinyName = scrutinyName || u.name;
  }
  if (input.scrutinyReviewerFacultyId) {
    scrutinyFacOid = assertValidOid(input.scrutinyReviewerFacultyId, 'scrutinyReviewerFacultyId');
    const f = await Faculty.findOne({ _id: scrutinyFacOid, collegeId }).populate('personId', 'name').lean();
    if (!f) throw new AppError(404, 'Scrutiny reviewer faculty not found');
    scrutinyName = scrutinyName || (f.personId as any)?.name || f.employeeCode;
    if (!scrutinyUserOid && f.personId) {
      const linkedUsr = await User.findOne({ collegeId, personId: (f.personId as any)._id ?? f.personId }).select('_id').lean();
      if (linkedUsr) scrutinyUserOid = linkedUsr._id as Types.ObjectId;
    }
  }
  if (
    (scrutinyUserOid && setterUserOid && String(scrutinyUserOid) === String(setterUserOid)) ||
    (scrutinyFacOid && setterFacultyOid && String(scrutinyFacOid) === String(setterFacultyOid))
  ) {
    throw new AppError(400, 'Scrutiny reviewer cannot be the same person as the paper setter');
  }

  const setCode = (input.setCode || 'A').trim().toUpperCase();
  const latest = await QuestionPaper.findOne({
    collegeId,
    examSessionId: sessionOid,
    courseId: courseOid,
    setCode,
  })
    .sort({ version: -1 })
    .select('version')
    .lean();
  const version = (latest?.version ?? 0) + 1;

  let doc;
  try {
    doc = await QuestionPaper.create({
      collegeId,
      examSessionId: sessionOid,
      semesterId,
      courseId: courseOid,
      questionPaperSchemaId: schemaOid,
      title: input.title.trim(),
      setCode,
      version,
      maxMarks: input.maxMarks ?? blueprintTotal,
      durationMinutes: input.durationMinutes ?? blueprintDuration,
      setterEvaluatorId: setterEvaluatorOid,
      setterFacultyId: setterFacultyOid,
      setterUserId: setterUserOid,
      setterName: resolvedSetterName,
      scrutinyReviewerUserId: scrutinyUserOid,
      scrutinyReviewerFacultyId: scrutinyFacOid,
      scrutinyReviewerName: scrutinyName,
      confidentialNotes: input.confidentialNotes?.trim(),
      status: 'draft',
      isSelectedRelease: false,
      workflowHistory: [
        {
          toStatus: 'draft',
          action: 'created',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: new Date(),
        },
      ],
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new AppError(409, 'Concurrent question paper assignment detected for this set; retry');
    }
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(doc._id),
    entityName: `${course.code}-Set${setCode}-v${version}`,
    action: 'create',
    changes: [
      { field: 'setCode', displayName: 'Set Code', oldValue: null, newValue: setCode },
      { field: 'setterName', displayName: 'Paper Setter', oldValue: null, newValue: resolvedSetterName },
    ],
    performedBy: actor.userName,
  });

  return doc;
}

export async function uploadQuestionPaperBinary(
  collegeId: string,
  qpId: string,
  file: { buffer: Buffer; mimetype: string; originalname: string },
  actor: QpActor,
  isConfidentialBranch: boolean,
  reqMeta: RequestMeta = {},
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId }).select('+storageKey +encryptionIv +encryptionTag');
  if (!qp) throw new AppError(404, 'Question paper not found');

  if (!isConfidentialBranch) {
    const roleInQp = await isAssignedSetterOrReviewer(collegeId, qp, actor);
    if (roleInQp !== 'setter') {
      throw new AppError(403, 'Only confidential Exam Branch or assigned paper setter may upload paper binary');
    }
  }

  if (!['draft', 'scrutiny_requested'].includes(qp.status)) {
    throw new AppError(409, `Cannot upload paper file in status "${qp.status}"`);
  }

  const meta = validateQuestionPaperFile(file.buffer, file.mimetype, file.originalname);
  const storageKey = buildQuestionPaperStorageKey(collegeId, String(qp._id), qp.version, meta.extension);
  const stored = await storeConfidentialQuestionPaper({
    storageKey,
    buffer: file.buffer,
    mimeType: meta.mimeType,
  });

  const oldProvider = qp.storageProvider;
  const oldKey = qp.storageKey;

  const casShaFilter = qp.sha256 ? { sha256: qp.sha256 } : { sha256: { $exists: false } };
  const updated = await QuestionPaper.findOneAndUpdate(
    { _id: id, collegeId, status: qp.status, ...casShaFilter },
    {
      $set: {
        storageProvider: stored.storageProvider,
        storageKey,
        fileName: file.originalname || `paper-set-${qp.setCode}-v${qp.version}.${meta.extension}`,
        mimeType: meta.mimeType,
        fileSizeBytes: file.buffer.length,
        sha256: meta.sha256,
        encryptionIv: stored.encryptionIv,
        encryptionTag: stored.encryptionTag,
      },
      $push: {
        accessLogs: {
          action: 'upload',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          role: actor.role,
          ip: reqMeta.ip,
          userAgent: reqMeta.userAgent,
          at: new Date(),
        },
      },
    },
    { new: true },
  );

  if (!updated) {
    await deleteConfidentialQuestionPaper({ storageProvider: stored.storageProvider, storageKey });
    throw new AppError(409, 'Question paper changed concurrently during upload');
  }

  if (oldKey && oldKey !== storageKey) {
    await deleteConfidentialQuestionPaper({ storageProvider: oldProvider, storageKey: oldKey });
  }

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [{ field: 'sha256', displayName: 'Confidential File SHA256', oldValue: qp.sha256 ?? null, newValue: meta.sha256 }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function submitQuestionPaper(
  collegeId: string,
  qpId: string,
  remarks: string | undefined,
  actor: QpActor,
  isConfidentialBranch: boolean,
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId }).select('+storageKey');
  if (!qp) throw new AppError(404, 'Question paper not found');
  if (!isConfidentialBranch) {
    const roleInQp = await isAssignedSetterOrReviewer(collegeId, qp, actor);
    if (roleInQp !== 'setter') throw new AppError(403, 'Only assigned setter or Exam Branch can submit');
  }
  if (!['draft', 'scrutiny_requested'].includes(qp.status)) {
    throw new AppError(409, `Question paper in status "${qp.status}" cannot be submitted`);
  }
  if (!qp.storageKey) {
    throw new AppError(409, 'Upload confidential question paper file before submitting');
  }

  const updated = await QuestionPaper.findOneAndUpdate(
    { _id: id, collegeId, status: qp.status },
    {
      $set: { status: 'submitted' },
      $push: {
        workflowHistory: {
          fromStatus: qp.status,
          toStatus: 'submitted',
          action: 'submitted',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          remarks,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Question paper changed concurrently; retry submission');

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: qp.status, newValue: 'submitted' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function scrutinizeQuestionPaper(
  collegeId: string,
  qpId: string,
  decision: 'approve' | 'request_changes',
  remarks: string,
  actor: QpActor,
  isConfidentialBranch: boolean,
  reqMeta: RequestMeta = {},
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId });
  if (!qp) throw new AppError(404, 'Question paper not found');

  if (!isConfidentialBranch) {
    const roleInQp = await isAssignedSetterOrReviewer(collegeId, qp, actor);
    if (roleInQp !== 'reviewer') {
      throw new AppError(403, 'Only confidential Exam Branch or assigned scrutinizer may scrutinize');
    }
  }
  await assertNotSelfSetter(collegeId, qp, actor, 'scrutinize');

  if (qp.status !== 'submitted') {
    throw new AppError(409, `Question paper must be submitted before scrutiny (current: "${qp.status}")`);
  }
  const toStatus: QuestionPaperStatus = decision === 'approve' ? 'scrutiny_approved' : 'scrutiny_requested';

  const updated = await QuestionPaper.findOneAndUpdate(
    { _id: id, collegeId, status: 'submitted' },
    {
      $set: {
        status: toStatus,
        scrutinyRemarks: remarks,
        scrutinyReviewerName: actor.userName,
        ...(actor.userId && Types.ObjectId.isValid(actor.userId) ? { scrutinyReviewerUserId: new Types.ObjectId(actor.userId) } : {}),
      },
      $push: {
        workflowHistory: {
          fromStatus: 'submitted',
          toStatus,
          action: decision === 'approve' ? 'scrutiny_approved' : 'scrutiny_requested',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          remarks,
          at: new Date(),
        },
        accessLogs: {
          action: 'scrutiny',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          role: actor.role,
          ip: reqMeta.ip,
          userAgent: reqMeta.userAgent,
          remarks,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Question paper state changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'submitted', newValue: toStatus }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function moderateQuestionPaper(
  collegeId: string,
  qpId: string,
  remarks: string,
  actor: QpActor,
  reqMeta: RequestMeta = {},
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId });
  if (!qp) throw new AppError(404, 'Question paper not found');
  await assertNotSelfSetter(collegeId, qp, actor, 'moderate');
  if (qp.status !== 'scrutiny_approved') {
    throw new AppError(409, `Question paper must pass scrutiny before moderation (current: "${qp.status}")`);
  }

  const updated = await QuestionPaper.findOneAndUpdate(
    { _id: id, collegeId, status: 'scrutiny_approved' },
    {
      $set: {
        status: 'moderated',
        moderationRemarks: remarks,
        moderatorName: actor.userName,
        ...(actor.userId && Types.ObjectId.isValid(actor.userId) ? { moderatorUserId: new Types.ObjectId(actor.userId) } : {}),
      },
      $push: {
        workflowHistory: {
          fromStatus: 'scrutiny_approved',
          toStatus: 'moderated',
          action: 'moderated',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          remarks,
          at: new Date(),
        },
        accessLogs: {
          action: 'moderate',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          role: actor.role,
          ip: reqMeta.ip,
          userAgent: reqMeta.userAgent,
          remarks,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Question paper state changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'scrutiny_approved', newValue: 'moderated' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function approveQuestionPaper(
  collegeId: string,
  qpId: string,
  remarks: string | undefined,
  actor: QpActor,
  reqMeta: RequestMeta = {},
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId }).select('+storageKey');
  if (!qp) throw new AppError(404, 'Question paper not found');
  await assertNotSelfSetter(collegeId, qp, actor, 'approve');
  if (qp.status !== 'moderated') {
    throw new AppError(409, `Question paper must be moderated before approval (current: "${qp.status}")`);
  }
  if (!qp.storageKey) {
    throw new AppError(409, 'Cannot approve a question paper without an encrypted binary file');
  }

  const updated = await QuestionPaper.findOneAndUpdate(
    { _id: id, collegeId, status: 'moderated' },
    {
      $set: {
        status: 'approved',
        approvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        approvedAt: new Date(),
      },
      $push: {
        workflowHistory: {
          fromStatus: 'moderated',
          toStatus: 'approved',
          action: 'approved',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          remarks,
          at: new Date(),
        },
        accessLogs: {
          action: 'approve',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          role: actor.role,
          ip: reqMeta.ip,
          userAgent: reqMeta.userAgent,
          remarks,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Question paper state changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'moderated', newValue: 'approved' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function releaseQuestionPaper(
  collegeId: string,
  qpId: string,
  input: { releaseWindowEnd?: string; emergencyReplace?: boolean; emergencyReason?: string },
  actor: QpActor,
  reqMeta: RequestMeta = {},
) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId }).select('+storageKey');
  if (!qp) throw new AppError(404, 'Question paper not found');
  if (qp.status !== 'approved') {
    throw new AppError(409, `Question paper must be approved before release (current: "${qp.status}")`);
  }
  if (!qp.storageKey) throw new AppError(409, 'Confidential file is missing');

  const priorReleased = await QuestionPaper.findOne({
    collegeId,
    examSessionId: qp.examSessionId,
    courseId: qp.courseId,
    status: 'released',
    _id: { $ne: qp._id },
  });

  if (priorReleased && !input.emergencyReplace) {
    throw new AppError(
      409,
      `Set ${priorReleased.setCode} v${priorReleased.version} is already released for this course. Use emergencyReplace with a documented reason to replace it.`,
    );
  }
  if (priorReleased && (!input.emergencyReason || input.emergencyReason.trim().length < 5)) {
    throw new AppError(400, 'emergencyReason is required when performing an emergency paper replacement');
  }

  const now = new Date();
  let archivedPriorId: Types.ObjectId | null = null;
  if (priorReleased) {
    const archivedPrior = await QuestionPaper.findOneAndUpdate(
      { _id: priorReleased._id, collegeId, status: 'released' },
      {
        $set: { status: 'archived', isSelectedRelease: false },
        $push: {
          workflowHistory: {
            fromStatus: 'released',
            toStatus: 'archived',
            action: 'emergency_replaced',
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            remarks: `Replaced by Set ${qp.setCode} v${qp.version}: ${input.emergencyReason}`,
            at: now,
          },
          accessLogs: {
            action: 'archive',
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            role: actor.role,
            ip: reqMeta.ip,
            userAgent: reqMeta.userAgent,
            remarks: `Replaced by ${String(qp._id)}`,
            at: now,
          },
        },
      },
      { new: true },
    );
    if (!archivedPrior) {
      throw new AppError(409, 'Prior released paper changed concurrently; retry emergency replacement');
    }
    archivedPriorId = archivedPrior._id as Types.ObjectId;
  }

  let updated: typeof qp | null = null;
  try {
    updated = await QuestionPaper.findOneAndUpdate(
      { _id: id, collegeId, status: 'approved' },
      {
        $set: {
          status: 'released',
          releasedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          releasedAt: now,
          releaseWindowEnd: input.releaseWindowEnd ? new Date(input.releaseWindowEnd) : new Date(now.getTime() + 6 * 3_600_000),
          isSelectedRelease: true,
          ...(archivedPriorId ? { replacedPaperId: archivedPriorId, emergencyReason: input.emergencyReason?.trim() } : {}),
        },
        $push: {
          workflowHistory: {
            fromStatus: 'approved',
            toStatus: 'released',
            action: archivedPriorId ? 'emergency_replace' : 'released',
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            remarks: input.emergencyReason,
            at: now,
          },
          accessLogs: {
            action: archivedPriorId ? 'emergency_replace' : 'release',
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            role: actor.role,
            ip: reqMeta.ip,
            userAgent: reqMeta.userAgent,
            remarks: input.emergencyReason,
            at: now,
          },
        },
      },
      { new: true },
    );
  } catch (err: any) {
    if (archivedPriorId) {
      await QuestionPaper.updateOne(
        { _id: archivedPriorId, collegeId, status: 'archived' },
        { $set: { status: 'released', isSelectedRelease: true } },
      ).catch(() => undefined);
    }
    if (err?.code === 11000) {
      throw new AppError(409, 'Another question paper set is already released for this course');
    }
    throw err;
  }
  if (!updated) {
    if (archivedPriorId) {
      await QuestionPaper.updateOne(
        { _id: archivedPriorId, collegeId, status: 'archived' },
        { $set: { status: 'released', isSelectedRelease: true } },
      ).catch(() => undefined);
    }
    throw new AppError(409, 'Question paper state changed concurrently');
  }

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Status', oldValue: 'approved', newValue: 'released' },
      ...(priorReleased
        ? [{ field: 'replacedPaperId', displayName: 'Emergency Replaced Paper', oldValue: String(priorReleased._id), newValue: input.emergencyReason }]
        : []),
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function downloadQuestionPaperBinary(
  collegeId: string,
  qpId: string,
  actor: QpActor,
  isConfidentialBranch: boolean,
  reqMeta: RequestMeta = {},
): Promise<{ buffer: Buffer; mimeType: string; fileName: string; sha256?: string }> {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId }).select('+storageKey +encryptionIv +encryptionTag');
  if (!qp) throw new AppError(404, 'Question paper not found');

  if (!isConfidentialBranch) {
    const roleInQp = await isAssignedSetterOrReviewer(collegeId, qp, actor);
    if (!roleInQp) {
      throw new AppError(403, 'Confidential access denied: you are not assigned to this question paper');
    }
    if (roleInQp === 'reviewer' && qp.status === 'draft') {
      throw new AppError(403, 'Question paper has not been submitted for review yet');
    }
  }

  if (!qp.storageKey || !qp.storageProvider || !qp.encryptionIv || !qp.encryptionTag) {
    throw new AppError(404, 'No confidential file uploaded for this question paper');
  }

  const buffer = await readConfidentialQuestionPaper({
    storageProvider: qp.storageProvider,
    storageKey: qp.storageKey,
    encryptionIv: qp.encryptionIv,
    encryptionTag: qp.encryptionTag,
  });

  const now = new Date();
  await QuestionPaper.updateOne(
    { _id: id, collegeId },
    {
      $push: {
        accessLogs: {
          action: 'download',
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          role: actor.role,
          ip: reqMeta.ip,
          userAgent: reqMeta.userAgent,
          at: now,
        },
      },
    },
  );

  await createAuditLog({
    collegeId,
    entityType: 'QuestionPaper',
    entityId: String(qp._id),
    entityName: `${qp.title} (Set ${qp.setCode} v${qp.version})`,
    action: 'update',
    changes: [
      { field: 'confidentialAccess', displayName: 'Confidential Download', oldValue: null, newValue: `${actor.userName} (${actor.role ?? 'staff'})` },
    ],
    performedBy: actor.userName,
  });

  return {
    buffer,
    mimeType: qp.mimeType || 'application/octet-stream',
    fileName: qp.fileName || `question-paper-${qp.setCode}-v${qp.version}.pdf`,
    sha256: qp.sha256,
  };
}

export async function getQuestionPaperAuditLogs(collegeId: string, qpId: string) {
  const id = assertValidOid(qpId, 'questionPaperId');
  const qp = await QuestionPaper.findOne({ _id: id, collegeId })
    .select('title setCode version status workflowHistory accessLogs')
    .lean();
  if (!qp) throw new AppError(404, 'Question paper not found');
  return qp;
}
