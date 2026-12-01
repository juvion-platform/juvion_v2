/**
 * exam-config-service — CRUD for the seven exam-administration
 * master-data entities with Phase 1 validation, reference checks,
 * immutability protection, search filtering, and audit logging.
 */

import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import { ExamRoom, IExamRoom } from '../../models/academic-ops/ExamRoom';
import { Evaluator, IEvaluator } from '../../models/academic-ops/Evaluator';
import { GradeTemplate, IGradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { ExamCentreTemplate, IExamCentreTemplate } from '../../models/academic-ops/ExamCentreTemplate';
import { QuestionPaperSchema, IQuestionPaperSchema } from '../../models/academic-ops/QuestionPaperSchema';
import { SignatureType, ISignatureType } from '../../models/academic-ops/SignatureType';
import { MoocSubject, IMoocSubject } from '../../models/academic-ops/MoocSubject';
import { ExamPolicyVersion } from '../../models/academic-ops/ExamPolicy';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { Course } from '../../models/academic-ops/Course';
import { Programme } from '../../models/academic-structure/Programme';
import { Regulation } from '../../models/academic-structure/Regulation';
import { Person } from '../../models/people/Person';
import { assertCollegeRef, assertCollegeRefs, escapeRegex } from './exam-refs';

type EntityId = string;

interface AuditParams {
  performedBy: string;
  entityType: string;
  entityId: EntityId;
  entityName: string;
  collegeId: string;
  action: 'create' | 'update' | 'delete';
}

async function audit(p: AuditParams) {
  await createAuditLog({
    collegeId: p.collegeId,
    entityType: p.entityType,
    entityId: p.entityId,
    entityName: p.entityName,
    action: p.action,
    changes: [],
    performedBy: p.performedBy,
  });
}

function addSearchOr(filter: Record<string, unknown>, search: string | undefined, fields: string[]) {
  const trimmed = search?.trim();
  if (!trimmed) return;
  const rx = new RegExp(escapeRegex(trimmed), 'i');
  filter.$or = fields.map((f) => ({ [f]: rx }));
}

function handleDuplicateError(err: unknown, message: string): never {
  if ((err as { code?: number } | null)?.code === 11000) {
    throw new AppError(409, message);
  }
  throw err;
}

// ─── ExamRoom ─────────────────────────────────────────────────────

export async function listExamRooms(collegeId: string, page = 1, limit = 50, status?: string, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  if (status) filter.status = status;
  addSearchOr(filter, search, ['code', 'name', 'building']);
  return paginate(ExamRoom, filter, page, limit);
}

export async function getExamRoom(collegeId: string, id: string) {
  const doc = await ExamRoom.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Exam room not found');
  return doc;
}

export async function createExamRoom(collegeId: string, data: Partial<IExamRoom>, performedBy: string) {
  try {
    const doc = await ExamRoom.create({ ...data, collegeId });
    await audit({ collegeId, entityType: 'ExamRoom', entityId: String(doc._id), entityName: doc.name, action: 'create', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'An exam room with this code already exists in this institution');
  }
}

export async function updateExamRoom(collegeId: string, id: string, data: Partial<IExamRoom>, performedBy: string) {
  try {
    const doc = await ExamRoom.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
    if (!doc) throw new AppError(404, 'Exam room not found');
    await audit({ collegeId, entityType: 'ExamRoom', entityId: String(doc._id), entityName: doc.name, action: 'update', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'An exam room with this code already exists in this institution');
  }
}

export async function deleteExamRoom(collegeId: string, id: string, performedBy: string) {
  const [inTemplate, inSeating] = await Promise.all([
    ExamCentreTemplate.exists({ collegeId, 'rooms.examRoomId': id }),
    SeatingPlan.exists({ collegeId, roomId: id }),
  ]);
  if (inTemplate || inSeating) {
    throw new AppError(409, 'Exam room is referenced by centre templates or seating plans and cannot be deleted');
  }
  const doc = await ExamRoom.findOneAndDelete({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Exam room not found');
  await audit({ collegeId, entityType: 'ExamRoom', entityId: String(doc._id), entityName: doc.name, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── Evaluator ────────────────────────────────────────────────────

export async function listEvaluators(collegeId: string, page = 1, limit = 50, status?: string, kind?: string, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  if (status) filter.status = status;
  if (kind) filter.kind = kind;
  addSearchOr(filter, search, ['name', 'email', 'designation', 'externalInstitution', 'subjectsApproved']);
  return paginate(Evaluator, filter, page, limit);
}

export async function getEvaluator(collegeId: string, id: string) {
  const doc = await Evaluator.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Evaluator not found');
  return doc;
}

export async function createEvaluator(collegeId: string, data: Partial<IEvaluator>, performedBy: string) {
  await assertCollegeRef(Person, collegeId, data.personId, 'personId');
  const doc = await Evaluator.create({ ...data, collegeId });
  await audit({ collegeId, entityType: 'Evaluator', entityId: String(doc._id), entityName: doc.name, action: 'create', performedBy });
  return doc;
}

export async function updateEvaluator(collegeId: string, id: string, data: Partial<IEvaluator>, performedBy: string) {
  await assertCollegeRef(Person, collegeId, data.personId, 'personId');
  const doc = await Evaluator.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
  if (!doc) throw new AppError(404, 'Evaluator not found');
  await audit({ collegeId, entityType: 'Evaluator', entityId: String(doc._id), entityName: doc.name, action: 'update', performedBy });
  return doc;
}

export async function deleteEvaluator(collegeId: string, id: string, performedBy: string) {
  const doc = await Evaluator.findOneAndDelete({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Evaluator not found');
  await audit({ collegeId, entityType: 'Evaluator', entityId: String(doc._id), entityName: doc.name, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── GradeTemplate ────────────────────────────────────────────────

export async function listGradeTemplates(collegeId: string, page = 1, limit = 50, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  addSearchOr(filter, search, ['name', 'scheme', 'basis', 'description']);
  const result = await paginate(GradeTemplate, filter, page, limit);
  const ids = result.items.map((i: any) => i._id);
  const lockedRows = ids.length
    ? await ExamPolicyVersion.distinct('gradeTemplateId', {
      collegeId,
      gradeTemplateId: { $in: ids },
      status: { $in: ['published', 'superseded'] },
    })
    : [];
  const lockedSet = new Set(lockedRows.map((x: any) => String(x)));
  return {
    ...result,
    items: result.items.map((item: any) => ({
      ...(typeof item.toObject === 'function' ? item.toObject() : item),
      isLockedByPolicy: lockedSet.has(String(item._id)),
    })),
  };
}

export async function getGradeTemplate(collegeId: string, id: string) {
  const doc = await GradeTemplate.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Grade template not found');
  const referencedByPublishedPolicy = !!(await ExamPolicyVersion.exists({
    collegeId,
    gradeTemplateId: id,
    status: { $in: ['published', 'superseded'] },
  }));
  return { ...doc.toObject(), isLockedByPolicy: referencedByPublishedPolicy };
}

export async function createGradeTemplate(collegeId: string, data: Partial<IGradeTemplate>, performedBy: string) {
  await Promise.all([
    assertCollegeRef(Programme, collegeId, data.programmeId, 'programmeId'),
    assertCollegeRef(Regulation, collegeId, data.regulationId, 'regulationId'),
  ]);
  const doc = await GradeTemplate.create({ ...data, collegeId });
  await audit({ collegeId, entityType: 'GradeTemplate', entityId: String(doc._id), entityName: doc.name, action: 'create', performedBy });
  return doc;
}

export async function updateGradeTemplate(collegeId: string, id: string, data: Partial<IGradeTemplate>, performedBy: string) {
  const locked = await ExamPolicyVersion.exists({
    collegeId,
    gradeTemplateId: id,
    status: { $in: ['published', 'superseded'] },
  });
  if (locked) {
    throw new AppError(409, 'Grade template is referenced by a published examination policy version and cannot be modified in place');
  }
  await Promise.all([
    assertCollegeRef(Programme, collegeId, data.programmeId, 'programmeId'),
    assertCollegeRef(Regulation, collegeId, data.regulationId, 'regulationId'),
  ]);
  const doc = await GradeTemplate.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
  if (!doc) throw new AppError(404, 'Grade template not found');
  await audit({ collegeId, entityType: 'GradeTemplate', entityId: String(doc._id), entityName: doc.name, action: 'update', performedBy });
  return doc;
}

export async function deleteGradeTemplate(collegeId: string, id: string, performedBy: string) {
  const referenced = await ExamPolicyVersion.exists({ collegeId, gradeTemplateId: id });
  if (referenced) {
    throw new AppError(409, 'Grade template is referenced by one or more examination policy versions and cannot be deleted');
  }
  const doc = await GradeTemplate.findOneAndDelete({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Grade template not found');
  await audit({ collegeId, entityType: 'GradeTemplate', entityId: String(doc._id), entityName: doc.name, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── ExamCentreTemplate ───────────────────────────────────────────

export async function listExamCentreTemplates(collegeId: string, page = 1, limit = 50, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  addSearchOr(filter, search, ['code', 'name', 'description']);
  return paginate(ExamCentreTemplate, filter, page, limit);
}

export async function getExamCentreTemplate(collegeId: string, id: string) {
  const doc = await ExamCentreTemplate.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Exam centre template not found');
  return doc;
}

export async function createExamCentreTemplate(collegeId: string, data: Partial<IExamCentreTemplate>, performedBy: string) {
  await assertCollegeRefs(ExamRoom, collegeId, (data.rooms ?? []).map((r) => r.examRoomId), 'rooms.examRoomId');
  try {
    const doc = await ExamCentreTemplate.create({ ...data, collegeId });
    await audit({ collegeId, entityType: 'ExamCentreTemplate', entityId: String(doc._id), entityName: doc.name, action: 'create', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'An exam centre template with this code already exists in this institution');
  }
}

export async function updateExamCentreTemplate(collegeId: string, id: string, data: Partial<IExamCentreTemplate>, performedBy: string) {
  await assertCollegeRefs(ExamRoom, collegeId, (data.rooms ?? []).map((r) => r.examRoomId), 'rooms.examRoomId');
  try {
    const doc = await ExamCentreTemplate.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
    if (!doc) throw new AppError(404, 'Exam centre template not found');
    await audit({ collegeId, entityType: 'ExamCentreTemplate', entityId: String(doc._id), entityName: doc.name, action: 'update', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'An exam centre template with this code already exists in this institution');
  }
}

export async function deleteExamCentreTemplate(collegeId: string, id: string, performedBy: string) {
  const doc = await ExamCentreTemplate.findOneAndDelete({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Exam centre template not found');
  await audit({ collegeId, entityType: 'ExamCentreTemplate', entityId: String(doc._id), entityName: doc.name, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── QuestionPaperSchema ──────────────────────────────────────────

export async function listQuestionPapers(collegeId: string, page = 1, limit = 50, status?: string, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  if (status) filter.status = status;
  addSearchOr(filter, search, ['name', 'examType', 'generalInstructions']);
  return paginate(QuestionPaperSchema, filter, page, limit);
}

export async function getQuestionPaper(collegeId: string, id: string) {
  const doc = await QuestionPaperSchema.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Question paper schema not found');
  return doc;
}

export async function createQuestionPaper(collegeId: string, data: Partial<IQuestionPaperSchema>, performedBy: string) {
  await Promise.all([
    assertCollegeRef(Programme, collegeId, data.programmeId, 'programmeId'),
    assertCollegeRef(Regulation, collegeId, data.regulationId, 'regulationId'),
    assertCollegeRef(Course, collegeId, data.courseId, 'courseId'),
  ]);
  const doc = await QuestionPaperSchema.create({ ...data, collegeId });
  await audit({ collegeId, entityType: 'QuestionPaperSchema', entityId: String(doc._id), entityName: doc.name, action: 'create', performedBy });
  return doc;
}

export async function updateQuestionPaper(collegeId: string, id: string, data: Partial<IQuestionPaperSchema>, performedBy: string) {
  await Promise.all([
    assertCollegeRef(Programme, collegeId, data.programmeId, 'programmeId'),
    assertCollegeRef(Regulation, collegeId, data.regulationId, 'regulationId'),
    assertCollegeRef(Course, collegeId, data.courseId, 'courseId'),
  ]);
  const doc = await QuestionPaperSchema.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
  if (!doc) throw new AppError(404, 'Question paper schema not found');
  await audit({ collegeId, entityType: 'QuestionPaperSchema', entityId: String(doc._id), entityName: doc.name, action: 'update', performedBy });
  return doc;
}

export async function deleteQuestionPaper(collegeId: string, id: string, performedBy: string) {
  const existing = await QuestionPaperSchema.findOne({ _id: id, collegeId });
  if (!existing) throw new AppError(404, 'Question paper schema not found');
  if (existing.status === 'approved') {
    throw new AppError(409, 'Approved question paper blueprints cannot be deleted; archive them instead');
  }
  await QuestionPaperSchema.deleteOne({ _id: id, collegeId });
  await audit({ collegeId, entityType: 'QuestionPaperSchema', entityId: String(existing._id), entityName: existing.name, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── SignatureType + versions ─────────────────────────────────────

export async function listSignatureTypes(collegeId: string, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  addSearchOr(filter, search, ['role', 'label', 'versions.holderName', 'versions.holderDesignation']);
  return SignatureType.find(filter).sort({ role: 1 }).lean();
}

export async function getSignatureType(collegeId: string, id: string) {
  const doc = await SignatureType.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'Signature type not found');
  return doc;
}

export async function createSignatureType(collegeId: string, data: Partial<ISignatureType>, performedBy: string) {
  try {
    const doc = await SignatureType.create({ ...data, collegeId });
    await audit({ collegeId, entityType: 'SignatureType', entityId: String(doc._id), entityName: doc.label, action: 'create', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'A signature role with this key already exists in this institution');
  }
}

export async function updateSignatureType(collegeId: string, id: string, data: Partial<ISignatureType>, performedBy: string) {
  try {
    const doc = await SignatureType.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
    if (!doc) throw new AppError(404, 'Signature type not found');
    await audit({ collegeId, entityType: 'SignatureType', entityId: String(doc._id), entityName: doc.label, action: 'update', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'A signature role with this key already exists in this institution');
  }
}

export async function deleteSignatureType(collegeId: string, id: string, performedBy: string) {
  const existing = await SignatureType.findOne({ _id: id, collegeId });
  if (!existing) throw new AppError(404, 'Signature type not found');
  if (existing.versions.some((v) => v.status === 'retired')) {
    throw new AppError(409, 'Signature slot retains historical retired versions for document verification and cannot be deleted');
  }
  await SignatureType.deleteOne({ _id: id, collegeId });
  await audit({ collegeId, entityType: 'SignatureType', entityId: String(existing._id), entityName: existing.label, action: 'delete', performedBy });
  return { deleted: true };
}

// ─── MoocSubject ──────────────────────────────────────────────────

export async function listMoocSubjects(collegeId: string, page = 1, limit = 50, status?: string, search?: string) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);
  if (status) filter.status = status;
  addSearchOr(filter, search, ['code', 'title', 'provider', 'providerCourseCode', 'ugcApprovalRef']);
  return paginate(MoocSubject, filter, page, limit);
}

export async function getMoocSubject(collegeId: string, id: string) {
  const doc = await MoocSubject.findOne({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'MOOC subject not found');
  return doc;
}

export async function createMoocSubject(collegeId: string, data: Partial<IMoocSubject>, performedBy: string) {
  await Promise.all([
    assertCollegeRef(Course, collegeId, data.equivalentCourseId, 'equivalentCourseId'),
    assertCollegeRef(Person, collegeId, data.mentorPersonId, 'mentorPersonId'),
  ]);
  try {
    const doc = await MoocSubject.create({ ...data, collegeId });
    await audit({ collegeId, entityType: 'MoocSubject', entityId: String(doc._id), entityName: doc.title, action: 'create', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'A MOOC subject with this code already exists in this institution');
  }
}

export async function updateMoocSubject(collegeId: string, id: string, data: Partial<IMoocSubject>, performedBy: string) {
  await Promise.all([
    assertCollegeRef(Course, collegeId, data.equivalentCourseId, 'equivalentCourseId'),
    assertCollegeRef(Person, collegeId, data.mentorPersonId, 'mentorPersonId'),
  ]);
  try {
    const doc = await MoocSubject.findOneAndUpdate({ _id: id, collegeId }, data, { new: true, runValidators: true });
    if (!doc) throw new AppError(404, 'MOOC subject not found');
    await audit({ collegeId, entityType: 'MoocSubject', entityId: String(doc._id), entityName: doc.title, action: 'update', performedBy });
    return doc;
  } catch (err) {
    return handleDuplicateError(err, 'A MOOC subject with this code already exists in this institution');
  }
}

export async function deleteMoocSubject(collegeId: string, id: string, performedBy: string) {
  const doc = await MoocSubject.findOneAndDelete({ _id: id, collegeId });
  if (!doc) throw new AppError(404, 'MOOC subject not found');
  await audit({ collegeId, entityType: 'MoocSubject', entityId: String(doc._id), entityName: doc.title, action: 'delete', performedBy });
  return { deleted: true };
}
