import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { scopeNotApplicable, scopeViaStudents } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { ExamAttendance, type ExamAttendanceStatus } from '../../models/academic-ops/ExamAttendance';
import { ExamIncident } from '../../models/academic-ops/ExamIncident';
import { ExamBooklet } from '../../models/academic-ops/ExamBooklet';
import { ExamAccommodation } from '../../models/academic-ops/ExamAccommodation';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { InvigilationRoster } from '../../models/academic-ops/InvigilationRoster';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { Student } from '../../models/people/Student';
import { Faculty } from '../../models/people/Faculty';
import { User } from '../../models/User';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertTimetableCourseScope } from './exam-timetable-service';
import { assertStudentVisible } from './result-visibility';

interface FacultyRoomScope {
  assigned: boolean;
  unrestricted: boolean;
  roomNames: Set<string>;
  roomIds: Set<string>;
}

async function getAssignedFacultyRoomScope(
  collegeId: string,
  userId: string | undefined,
  examScheduleId: Types.ObjectId,
): Promise<FacultyRoomScope> {
  const empty: FacultyRoomScope = { assigned: false, unrestricted: false, roomNames: new Set(), roomIds: new Set() };
  if (!userId) return empty;
  const user = await User.findOne({ _id: userId, collegeId }).select('personId').lean();
  if (!user?.personId) return empty;
  const fac = await Faculty.findOne({ collegeId, personId: user.personId }).select('_id').lean();
  if (!fac) return empty;

  const [roster, inSched] = await Promise.all([
    InvigilationRoster.findOne({ collegeId, examScheduleId, status: 'published' }).select('duties').lean(),
    ExamSchedule.exists({ collegeId, _id: examScheduleId, invigilatorIds: fac._id }),
  ]);

  if (roster) {
    const mine = (roster.duties ?? []).filter((d) => String(d.facultyId) === String(fac._id) && d.status !== 'replaced');
    if (mine.length === 0) return empty;
    return {
      assigned: true,
      unrestricted: false,
      roomNames: new Set(mine.map((d) => d.roomName)),
      roomIds: new Set(mine.filter((d) => d.roomId).map((d) => String(d.roomId))),
    };
  }

  if (inSched) {
    return { assigned: true, unrestricted: true, roomNames: new Set(), roomIds: new Set() };
  }
  return empty;
}

function matchesRoomScope(roomScope: FacultyRoomScope | null, roomId?: unknown, roomName?: string | null): boolean {
  if (!roomScope || roomScope.unrestricted) return true;
  if (roomId && roomScope.roomIds.has(String(roomId))) return true;
  if (roomName && roomScope.roomNames.has(roomName)) return true;
  return false;
}

async function assertAttendanceRosterAccess(
  collegeId: string,
  sched: any,
  userId: string | undefined,
  scope?: AuthScope,
  actorRole?: string,
): Promise<FacultyRoomScope | null> {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot access exam attendance rosters');
  if (actorRole === 'faculty') {
    const roomScope = await getAssignedFacultyRoomScope(collegeId, userId, sched._id);
    if (!roomScope.assigned) {
      throw new AppError(403, 'Only assigned invigilators can access or mark attendance for this examination');
    }
    return roomScope;
  }
  if (scope?.departmentOnly) {
    const roomScope = await getAssignedFacultyRoomScope(collegeId, userId, sched._id);
    if (!roomScope.assigned) {
      await assertTimetableCourseScope(collegeId, sched.courseId, scope);
      return null;
    }
    return roomScope;
  }
  return null;
}

export async function getScheduleAttendanceRoster(
  collegeId: string,
  examScheduleId: string,
  actorUserId?: string,
  scope?: AuthScope,
  actorRole?: string,
) {
  if (!Types.ObjectId.isValid(examScheduleId)) throw new AppError(400, 'Invalid examScheduleId');
  const sched: any = await ExamSchedule.findOne({ _id: examScheduleId, collegeId })
    .populate('courseId', 'code name')
    .populate('examSessionId', 'code name')
    .lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  const facultyRoomScope = await assertAttendanceRosterAccess(collegeId, sched, actorUserId, scope, actorRole);

  const [existing, regs, seatingPlans] = await Promise.all([
    ExamAttendance.findOne({ collegeId, examScheduleId: sched._id })
      .populate('records.studentId', 'rollNumber registrationNumber personId')
      .lean(),
    ExamRegistration.find({
      collegeId,
      examSessionId: sched.examSessionId?._id ?? sched.examSessionId,
      courseId: sched.courseId?._id ?? sched.courseId,
      status: 'approved',
      isEligible: true,
    })
      .populate({
        path: 'studentId',
        select: 'rollNumber registrationNumber personId',
        populate: { path: 'personId', select: 'name firstName lastName' },
      })
      .sort({ _id: 1 })
      .lean(),
    SeatingPlan.find({ collegeId, examScheduleId: sched._id }).lean(),
  ]);

  const seatMap = new Map<string, { seatNumber: string; roomName: string; roomId?: string }>();
  for (const p of seatingPlans) {
    for (const a of p.assignments ?? []) {
      seatMap.set(String(a.studentId), {
        seatNumber: a.seatNumber,
        roomName: p.roomName,
        roomId: p.roomId ? String(p.roomId) : undefined,
      });
    }
  }

  const existingByStu = new Map((existing?.records ?? []).map((r: any) => [String(r.studentId?._id ?? r.studentId), r]));
  const fullRoster = regs.map((r: any) => {
    const sid = String(r.studentId?._id ?? r.studentId);
    const prev = existingByStu.get(sid);
    const seat = seatMap.get(sid);
    const stu = r.studentId;
    const stuName =
      stu?.personId?.name ||
      [stu?.personId?.firstName, stu?.personId?.lastName].filter(Boolean).join(' ') ||
      stu?.rollNumber ||
      'Student';
    return {
      studentId: sid,
      examRegistrationId: String(r._id),
      rollNumber: stu?.rollNumber ?? stu?.registrationNumber ?? sid,
      studentName: stuName,
      seatNumber: seat?.seatNumber ?? prev?.seatNumber ?? null,
      roomName: seat?.roomName ?? prev?.roomName ?? sched.venue ?? null,
      roomId: seat?.roomId ?? null,
      status: prev?.status ?? 'present',
      remarks: prev?.remarks ?? '',
    };
  });

  const roster =
    facultyRoomScope && !facultyRoomScope.unrestricted && seatingPlans.length > 0
      ? fullRoster.filter((row) => matchesRoomScope(facultyRoomScope, row.roomId, row.roomName))
      : fullRoster;

  return {
    schedule: sched,
    assignedRooms: facultyRoomScope && !facultyRoomScope.unrestricted ? Array.from(facultyRoomScope.roomNames) : null,
    finalized: Boolean(existing?.finalized),
    finalizedAt: existing?.finalizedAt ?? null,
    finalizedByName: existing?.finalizedByName ?? null,
    correctionHistory: existing?.correctionHistory ?? [],
    roster,
  };
}

export async function saveExamAttendanceDraft(
  collegeId: string,
  input: {
    examScheduleId: string;
    entries: Array<{ studentId: string; status: ExamAttendanceStatus; remarks?: string }>;
  },
  actor: { userId?: string; userName: string; role?: string },
  scope?: AuthScope,
) {
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  if (!sched.examSessionId) throw new AppError(409, 'Schedule requires an examination session');
  const facultyRoomScope = await assertAttendanceRosterAccess(collegeId, sched, actor.userId, scope, actor.role);
  if (!['approved', 'scheduled', 'conducted'].includes(sched.status)) {
    throw new AppError(409, `Attendance cannot be recorded for schedule in "${sched.status}" status`);
  }

  const existing = await ExamAttendance.findOne({ collegeId, examScheduleId: sched._id });
  if (existing?.finalized) {
    throw new AppError(409, 'Attendance roster is already finalized; authorized Principal correction is required');
  }

  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId: sched.examSessionId,
    courseId: sched.courseId,
    status: 'approved',
    isEligible: true,
  })
    .select('_id studentId')
    .lean();
  const regByStu = new Map(regs.map((r) => [String(r.studentId), r._id]));

  const seatingPlans = await SeatingPlan.find({ collegeId, examScheduleId: sched._id }).lean();
  const seatMap = new Map<string, { seatNumber: string; roomName: string; roomId?: string }>();
  for (const p of seatingPlans) {
    for (const a of p.assignments ?? []) {
      seatMap.set(String(a.studentId), {
        seatNumber: a.seatNumber,
        roomName: p.roomName,
        roomId: p.roomId ? String(p.roomId) : undefined,
      });
    }
  }

  const now = new Date();
  const nextByStu = new Map<string, any>();
  for (const prev of existing?.records ?? []) {
    nextByStu.set(String(prev.studentId), prev);
  }
  for (const e of input.entries) {
    const regId = regByStu.get(e.studentId);
    if (!regId) {
      throw new AppError(400, `Student ${e.studentId} does not hold an approved eligible registration for this exam`);
    }
    const seat = seatMap.get(e.studentId);
    if (facultyRoomScope && !facultyRoomScope.unrestricted && seatingPlans.length > 0) {
      if (!seat || !matchesRoomScope(facultyRoomScope, seat.roomId, seat.roomName)) {
        throw new AppError(403, `Student ${e.studentId} is seated in another hall outside your assigned invigilation rooms`);
      }
    }
    nextByStu.set(e.studentId, {
      studentId: new Types.ObjectId(e.studentId),
      examRegistrationId: regId,
      seatNumber: seat?.seatNumber,
      roomName: seat?.roomName ?? sched.venue,
      status: e.status,
      remarks: e.remarks,
      markedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      markedAt: now,
    });
  }

  let doc: any;
  try {
    if (existing) {
      doc = await ExamAttendance.findOneAndUpdate(
        { _id: existing._id, collegeId, finalized: { $ne: true }, version: existing.version },
        {
          $set: {
            records: Array.from(nextByStu.values()),
            courseId: sched.courseId,
            date: sched.date,
          },
          $inc: { version: 1 },
        },
        { new: true },
      );
      if (!doc) {
        throw new AppError(409, 'Attendance sheet was modified or finalized concurrently; refresh and retry');
      }
    } else {
      doc = await ExamAttendance.findOneAndUpdate(
        { collegeId, examScheduleId: sched._id, finalized: { $ne: true } },
        {
          $set: {
            records: Array.from(nextByStu.values()),
            courseId: sched.courseId,
            date: sched.date,
          },
          $setOnInsert: {
            collegeId,
            examSessionId: sched.examSessionId,
            examScheduleId: sched._id,
            finalized: false,
          },
          $inc: { version: 1 },
        },
        { upsert: true, new: true },
      );
    }
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (err?.code === 11000 || err?.code === 11001) {
      throw new AppError(409, 'Attendance sheet was initialized or finalized concurrently; refresh and retry');
    }
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamAttendance',
    entityId: String(doc._id),
    entityName: `Att-${String(sched._id).slice(-6)}`,
    action: 'update',
    changes: [{ field: 'markedCount', displayName: 'Marked Records', oldValue: null, newValue: input.entries.length }],
    performedBy: actor.userName,
  });

  return doc;
}

export async function finalizeExamAttendance(
  collegeId: string,
  input: { examScheduleId: string; reason?: string },
  actor: { userId?: string; userName: string; role?: string },
  scope?: AuthScope,
) {
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  const facultyRoomScope = await assertAttendanceRosterAccess(collegeId, sched, actor.userId, scope, actor.role);

  if (facultyRoomScope && !facultyRoomScope.unrestricted) {
    const seatingPlans = await SeatingPlan.find({ collegeId, examScheduleId: sched._id }).select('roomId roomName').lean();
    if (seatingPlans.some((p) => !matchesRoomScope(facultyRoomScope, p.roomId, p.roomName))) {
      throw new AppError(403, 'Multi-hall examination attendance must be finalized by the Examination Branch');
    }
  }

  const existing = await ExamAttendance.findOne({ collegeId, examScheduleId: sched._id });
  if (!existing || existing.records.length === 0) {
    throw new AppError(409, 'Save examination attendance before finalizing');
  }
  if (existing.finalized) return existing;

  const expectedCount = await ExamRegistration.countDocuments({
    collegeId,
    examSessionId: sched.examSessionId,
    courseId: sched.courseId,
    status: 'approved',
    isEligible: true,
  });
  if (existing.records.length < expectedCount) {
    throw new AppError(409, `Attendance covers ${existing.records.length}/${expectedCount} approved candidates; mark all candidates before finalizing`);
  }

  const updated = await ExamAttendance.findOneAndUpdate(
    { _id: existing._id, collegeId, finalized: false },
    {
      $set: {
        finalized: true,
        finalizedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        finalizedByName: actor.userName,
        finalizedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Attendance finalized concurrently');

  if (sched.status === 'scheduled') {
    await ExamSchedule.updateOne({ _id: sched._id, collegeId, status: 'scheduled' }, { $set: { status: 'conducted' } });
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamAttendance',
    entityId: String(updated._id),
    entityName: `AttFinalize-${String(sched._id).slice(-6)}`,
    action: 'publish',
    changes: [
      { field: 'finalized', displayName: 'Finalized', oldValue: false, newValue: true },
      ...(input.reason ? [{ field: 'reason', displayName: 'Notes', oldValue: null, newValue: input.reason }] : []),
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function correctExamAttendance(
  collegeId: string,
  examScheduleId: string,
  input: { studentId: string; toStatus: ExamAttendanceStatus; reason: string },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(examScheduleId)) throw new AppError(400, 'Invalid examScheduleId');
  await assertStudentVisible(collegeId, input.studentId, scope);

  const doc = await ExamAttendance.findOne({ collegeId, examScheduleId });
  if (!doc) throw new AppError(404, 'Attendance record not found');
  if (!doc.finalized) {
    throw new AppError(409, 'Use regular attendance save for unfinalized rosters');
  }

  const idx = doc.records.findIndex((r) => String(r.studentId) === input.studentId);
  if (idx < 0) throw new AppError(404, 'Student record not found on attendance sheet');

  const curVersion = doc.version;
  const fromStatus = doc.records[idx]!.status;
  doc.records[idx]!.status = input.toStatus;
  doc.records[idx]!.remarks = input.reason;
  doc.records[idx]!.markedBy = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
  doc.records[idx]!.markedAt = new Date();
  const correctionEntry = {
    studentId: new Types.ObjectId(input.studentId),
    fromStatus,
    toStatus: input.toStatus,
    reason: input.reason,
    actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    actorName: actor.userName,
    at: new Date(),
  };

  const updatedDoc = await ExamAttendance.findOneAndUpdate(
    { _id: doc._id, collegeId, finalized: true, version: curVersion },
    {
      $set: { records: doc.records },
      $push: { correctionHistory: correctionEntry },
      $inc: { version: 1 },
    },
    { new: true },
  );
  if (!updatedDoc) {
    throw new AppError(409, 'Attendance correction conflicted with a concurrent update; refresh and retry');
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamAttendance',
    entityId: String(updatedDoc._id),
    entityName: `AttCorrection-${input.studentId.slice(-6)}`,
    studentId: input.studentId as any,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Attendance Status', oldValue: fromStatus, newValue: input.toStatus },
      { field: 'reason', displayName: 'Correction Reason', oldValue: null, newValue: input.reason },
    ],
    performedBy: actor.userName,
  });

  return updatedDoc;
}

// ═══ Confidential Examination Incidents ══════════════════════════════

export async function listExamIncidents(
  collegeId: string,
  params: { examSessionId?: string; status?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Confidential examination incidents cannot be viewed by students');
  const filter: Record<string, unknown> = { collegeId };
  if (params.examSessionId && Types.ObjectId.isValid(params.examSessionId)) {
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }
  if (params.status) filter.status = params.status;
  await scopeViaStudents(filter, scope, collegeId, Student);
  scopeNotApplicable(filter);

  const items = await ExamIncident.find(filter)
    .populate('studentId', 'rollNumber registrationNumber personId')
    .populate('courseId', 'code name')
    .populate('examScheduleId', 'date startTime endTime venue')
    .sort({ reportedAt: -1 })
    .limit(500)
    .lean();
  return { items };
}

export async function reportExamIncident(
  collegeId: string,
  input: {
    examSessionId: string;
    examScheduleId: string;
    studentId: string;
    roomName?: string;
    severity: 'low' | 'medium' | 'high' | 'critical';
    category: 'impersonation' | 'copying' | 'electronic_device' | 'disturbance' | 'other';
    description: string;
    seizedItems?: string;
  },
  actor: { userId?: string; userName: string; role?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId, examSessionId: input.examSessionId }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found in session');
  const facultyRoomScope = await assertAttendanceRosterAccess(collegeId, sched, actor.userId, scope, actor.role);

  const stu = await Student.findOne({ _id: input.studentId, collegeId }).select('_id').lean();
  if (!stu) throw new AppError(404, 'Student not found in institution');
  const reg = await ExamRegistration.findOne({
    collegeId,
    examSessionId: sched.examSessionId,
    courseId: sched.courseId,
    studentId: input.studentId,
    status: { $nin: ['rejected', 'cancelled'] },
  }).lean();
  if (!reg) {
    throw new AppError(403, 'Selected student does not hold an active registration for this exam schedule');
  }
  if (facultyRoomScope && !facultyRoomScope.unrestricted) {
    if (input.roomName && !matchesRoomScope(facultyRoomScope, undefined, input.roomName)) {
      throw new AppError(403, 'Cannot report an incident for a room outside your assigned invigilation duty');
    }
    const plans = await SeatingPlan.find({ collegeId, examScheduleId: sched._id }).select('roomId roomName assignments.studentId').lean();
    if (plans.length > 0) {
      const seatPlan = plans.find((p) => (p.assignments ?? []).some((a: any) => String(a.studentId) === input.studentId));
      if (!seatPlan || !matchesRoomScope(facultyRoomScope, seatPlan.roomId, seatPlan.roomName)) {
        throw new AppError(403, 'Selected candidate is assigned to a different hall outside your invigilation room');
      }
    }
  }

  const now = new Date();
  const doc = await ExamIncident.create({
    collegeId,
    examSessionId: sched.examSessionId,
    examScheduleId: sched._id,
    courseId: sched.courseId,
    studentId: input.studentId,
    examRegistrationId: reg?._id,
    roomName: input.roomName ?? sched.venue,
    severity: input.severity,
    category: input.category,
    description: input.description,
    seizedItems: input.seizedItems,
    status: 'reported',
    confidential: true,
    reportedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
    reportedByName: actor.userName,
    reportedAt: now,
    history: [{ action: 'reported', notes: input.description, actorId: actor.userId as any, actorName: actor.userName, at: now }],
  });

  await createAuditLog({
    collegeId,
    entityType: 'ExamIncident',
    entityId: String(doc._id),
    entityName: `Incident-${String(doc._id).slice(-6)}`,
    studentId: input.studentId as any,
    action: 'create',
    changes: [{ field: 'category', displayName: 'Incident Category', oldValue: null, newValue: `${input.category} (${input.severity})` }],
    performedBy: actor.userName,
  });

  return doc;
}

export async function reviewExamIncident(
  collegeId: string,
  incidentId: string,
  input: { status: 'under_review' | 'resolved' | 'dismissed'; committeeDecision?: string; actionRecommended?: 'none' | 'warning' | 'refer_to_committee' },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(incidentId)) throw new AppError(400, 'Invalid incident identifier');
  const doc = await ExamIncident.findOne({ _id: incidentId, collegeId });
  if (!doc) throw new AppError(404, 'Examination incident not found');
  await assertStudentVisible(collegeId, String(doc.studentId), scope);

  const prev = doc.status;
  const now = new Date();
  const updatedDoc = await ExamIncident.findOneAndUpdate(
    { _id: incidentId, collegeId, status: prev },
    {
      $set: {
        status: input.status,
        ...(input.committeeDecision !== undefined ? { committeeDecision: input.committeeDecision } : {}),
        ...(input.actionRecommended ? { actionRecommended: input.actionRecommended } : {}),
        ...(input.status === 'resolved' || input.status === 'dismissed'
          ? {
              resolvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
              resolvedByName: actor.userName,
              resolvedAt: now,
            }
          : {}),
      },
      $push: {
        history: {
          action: input.status === 'under_review' ? 'review_started' : input.status,
          notes: input.committeeDecision,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: now,
        },
      },
    },
    { new: true },
  );
  if (!updatedDoc) throw new AppError(409, 'Incident was updated concurrently; refresh and retry');

  // Explicitly NEVER auto-fail GradeCard or SemesterResult here: confidential review only!
  await createAuditLog({
    collegeId,
    entityType: 'ExamIncident',
    entityId: String(updatedDoc._id),
    entityName: `Incident-${String(updatedDoc._id).slice(-6)}`,
    studentId: updatedDoc.studentId as any,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Incident Status', oldValue: prev, newValue: input.status },
      ...(input.committeeDecision ? [{ field: 'committeeDecision', displayName: 'Committee Decision', oldValue: null, newValue: input.committeeDecision }] : []),
    ],
    performedBy: actor.userName,
  });

  return updatedDoc;
}

// ═══ Answer Booklet Serial Inventory & Reconciliation ════════════════

export async function listExamBooklets(
  collegeId: string,
  params: { examSessionId?: string; examScheduleId?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const filter: Record<string, unknown> = { collegeId };
  if (params.examSessionId && Types.ObjectId.isValid(params.examSessionId)) {
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }
  if (params.examScheduleId && Types.ObjectId.isValid(params.examScheduleId)) {
    filter.examScheduleId = new Types.ObjectId(params.examScheduleId);
  }
  if (scope?.departmentOnly) {
    if (!scope.departmentId) return { items: [] };
    const scheds = await ExamSchedule.find({
      collegeId,
      ...(params.examSessionId && Types.ObjectId.isValid(params.examSessionId)
        ? { examSessionId: new Types.ObjectId(params.examSessionId) }
        : {}),
    })
      .populate('courseId', 'departmentId')
      .select('_id courseId')
      .lean();
    const allowedIds = scheds.filter((s: any) => String(s.courseId?.departmentId) === scope.departmentId).map((s) => s._id);
    filter.examScheduleId =
      params.examScheduleId && Types.ObjectId.isValid(params.examScheduleId)
        ? allowedIds.some((id) => String(id) === params.examScheduleId)
          ? new Types.ObjectId(params.examScheduleId)
          : new Types.ObjectId()
        : { $in: allowedIds };
  }
  scopeNotApplicable(filter);

  const items = await ExamBooklet.find(filter)
    .populate({
      path: 'examScheduleId',
      select: 'courseId date startTime endTime',
      populate: { path: 'courseId', select: 'code name' },
    })
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  return { items };
}

export async function issueBookletBundle(
  collegeId: string,
  input: {
    examSessionId: string;
    examScheduleId: string;
    roomId?: string;
    roomName: string;
    seriesPrefix: string;
    serialStart: number;
    serialEnd: number;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (['draft', 'completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot issue answer booklets for a ${pinned.session.status} examination session`);
  }
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId, examSessionId: pinned.session._id }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found in session');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!['approved', 'scheduled', 'conducted'].includes(sched.status)) {
    throw new AppError(409, `Booklets require an approved or published schedule (current status: ${sched.status})`);
  }

  if (input.roomId) {
    const room = await ExamRoom.findOne({ _id: input.roomId, collegeId }).lean();
    if (!room) throw new AppError(400, 'Room not found in institution');
  }

  const prefix = input.seriesPrefix.trim().toUpperCase();
  const overlapping = await ExamBooklet.findOne({
    collegeId,
    examSessionId: pinned.session._id,
    seriesPrefix: prefix,
    serialStart: { $lte: input.serialEnd },
    serialEnd: { $gte: input.serialStart },
  }).lean();
  if (overlapping) {
    throw new AppError(
      409,
      `Booklet serial range ${prefix}-${input.serialStart}..${input.serialEnd} overlaps existing allocation (${overlapping.roomName})`,
    );
  }

  const issuances: any[] = [];
  for (let sn = input.serialStart; sn <= input.serialEnd; sn++) {
    issuances.push({ serialNumber: sn, status: 'unused' });
  }

  let doc: any;
  try {
    doc = await ExamBooklet.create({
      collegeId,
      examSessionId: pinned.session._id,
      examScheduleId: sched._id,
      roomId: input.roomId ? new Types.ObjectId(input.roomId) : undefined,
      roomName: input.roomName,
      seriesPrefix: prefix,
      serialStart: input.serialStart,
      serialEnd: input.serialEnd,
      totalAllocated: issuances.length,
      issuances,
      reconciled: false,
      discrepancyCount: 0,
    });
  } catch (err: any) {
    if (err?.code === 11000 || err?.code === 11001) {
      throw new AppError(409, `Booklet bundle (${prefix}) for this room & schedule already exists`);
    }
    throw err;
  }

  // Post-insert TOCTOU check for cross-room / concurrent serial overlap
  const raceOverlap = await ExamBooklet.findOne({
    _id: { $ne: doc._id },
    collegeId,
    examSessionId: pinned.session._id,
    seriesPrefix: prefix,
    serialStart: { $lte: input.serialEnd },
    serialEnd: { $gte: input.serialStart },
  }).lean();
  if (raceOverlap) {
    await ExamBooklet.deleteOne({ _id: doc._id });
    throw new AppError(
      409,
      `Booklet serial range ${prefix}-${input.serialStart}..${input.serialEnd} overlapped concurrently (${raceOverlap.roomName})`,
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamBooklet',
    entityId: String(doc._id),
    entityName: `${prefix}:${input.serialStart}-${input.serialEnd}`,
    action: 'create',
    changes: [{ field: 'totalAllocated', displayName: 'Booklets Issued', oldValue: 0, newValue: issuances.length }],
    performedBy: actor.userName,
  });

  return doc;
}

export async function recordBookletUsage(
  collegeId: string,
  bundleId: string,
  input: { serialNumbers: number[]; status: 'issued' | 'returned' | 'damaged' | 'missing'; studentId?: string; remarks?: string },
  actor: { userId?: string; userName: string; role?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(bundleId)) throw new AppError(400, 'Invalid booklet bundle identifier');
  const bundle = await ExamBooklet.findOne({ _id: bundleId, collegeId });
  if (!bundle) throw new AppError(404, 'Booklet bundle not found');
  if (bundle.reconciled) {
    throw new AppError(409, 'Booklet bundle is already reconciled');
  }

  const sched = await ExamSchedule.findOne({ _id: bundle.examScheduleId, collegeId }).lean();
  if (sched) {
    const facultyRoomScope = await assertAttendanceRosterAccess(collegeId, sched, actor.userId, scope, actor.role);
    if (facultyRoomScope && !facultyRoomScope.unrestricted && !matchesRoomScope(facultyRoomScope, bundle.roomId, bundle.roomName)) {
      throw new AppError(403, 'You can only update booklet usage for your assigned examination hall');
    }
  }

  if (input.studentId) {
    const stu = await Student.findOne({ _id: input.studentId, collegeId }).select('_id').lean();
    if (!stu) throw new AppError(400, 'Student not found in institution');
  }

  const curV = (bundle as any).__v ?? 0;
  const targetSet = new Set(input.serialNumbers);
  const now = new Date();
  let updatedCount = 0;

  for (const item of bundle.issuances) {
    if (!targetSet.has(item.serialNumber)) continue;
    item.status = input.status;
    if (input.status === 'issued') {
      item.issuedBy = actor.userId ? new Types.ObjectId(actor.userId) : undefined;
      item.issuedAt = now;
      if (input.studentId) item.studentId = new Types.ObjectId(input.studentId);
    } else if (input.status === 'returned') {
      item.returnedAt = now;
    }
    if (input.remarks) item.remarks = input.remarks;
    updatedCount += 1;
  }

  if (updatedCount !== targetSet.size) {
    throw new AppError(400, 'One or more serial numbers do not belong to this booklet bundle');
  }

  const nextDiscrepancy = bundle.issuances.filter((i) => i.status === 'issued' || i.status === 'missing').length;
  const updatedBundle = await ExamBooklet.findOneAndUpdate(
    { _id: bundleId, collegeId, reconciled: false, __v: curV },
    { $set: { issuances: bundle.issuances, discrepancyCount: nextDiscrepancy }, $inc: { __v: 1 } },
    { new: true },
  );
  if (!updatedBundle) {
    throw new AppError(409, 'Booklet bundle was modified or reconciled concurrently; refresh and retry');
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamBooklet',
    entityId: String(updatedBundle._id),
    entityName: `${updatedBundle.seriesPrefix}-${updatedBundle.roomName}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Booklet Update', oldValue: null, newValue: `${updatedCount} marked ${input.status}` }],
    performedBy: actor.userName,
  });

  return updatedBundle;
}

export async function reconcileBookletBundle(
  collegeId: string,
  bundleId: string,
  notes: string | undefined,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(bundleId)) throw new AppError(400, 'Invalid booklet bundle identifier');
  const bundle = await ExamBooklet.findOne({ _id: bundleId, collegeId });
  if (!bundle) throw new AppError(404, 'Booklet bundle not found');
  if (bundle.reconciled) {
    throw new AppError(409, 'Booklet bundle is already reconciled');
  }
  const sched = await ExamSchedule.findOne({ _id: bundle.examScheduleId, collegeId }).lean();
  if (sched) await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (bundle.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(bundle.examSessionId));
    if (['completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
      throw new AppError(409, `Cannot reconcile booklet bundles on a ${pinned.session.status} session`);
    }
  }

  const outstanding = bundle.issuances.filter((i) => i.status === 'issued' || i.status === 'missing').length;
  if (outstanding > 0 && !notes) {
    throw new AppError(409, `${outstanding} booklet(s) are still unreturned or missing; record return or provide discrepancy reconciliation notes`);
  }

  const curV = (bundle as any).__v ?? 0;
  const updatedBundle = await ExamBooklet.findOneAndUpdate(
    { _id: bundleId, collegeId, reconciled: false, __v: curV },
    {
      $set: {
        reconciled: true,
        discrepancyCount: outstanding,
        reconciliationNotes: notes,
        reconciledBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        reconciledByName: actor.userName,
        reconciledAt: new Date(),
      },
      $inc: { __v: 1 },
    },
    { new: true },
  );
  if (!updatedBundle) {
    throw new AppError(409, 'Booklet bundle changed concurrently; refresh and retry');
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamBooklet',
    entityId: String(updatedBundle._id),
    entityName: `${updatedBundle.seriesPrefix}:${updatedBundle.serialStart}-${updatedBundle.serialEnd}`,
    action: 'publish',
    changes: [{ field: 'reconciled', displayName: 'Reconciled', oldValue: false, newValue: true }],
    performedBy: actor.userName,
  });

  return updatedBundle;
}

// ═══ Operational Accommodations (Medical Evidence Excluded) ═══════════

export async function listExamAccommodations(
  collegeId: string,
  params: { examSessionId?: string; status?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly && !scope.studentId) return { items: [] };
  const filter: Record<string, unknown> = { collegeId };
  if (params.examSessionId && Types.ObjectId.isValid(params.examSessionId)) {
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }
  if (params.status) filter.status = params.status;
  await scopeViaStudents(filter, scope, collegeId, Student);
  if (scope?.selfOnly && scope.studentId) {
    filter.$and = [...((filter.$and as any[]) ?? []), { studentId: new Types.ObjectId(scope.studentId) }];
  }
  scopeNotApplicable(filter);

  // Never select `medicalReferenceCode` on list endpoints
  const items = await ExamAccommodation.find(filter)
    .select('-medicalReferenceCode')
    .populate('studentId', 'rollNumber registrationNumber personId')
    .populate('assignedRoomId', 'code name floor')
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();
  return { items };
}

export async function upsertExamAccommodation(
  collegeId: string,
  input: {
    examSessionId: string;
    studentId: string;
    arrangementType: 'scribe' | 'extra_time_minutes' | 'ground_floor_room' | 'enlarged_print' | 'separate_room' | 'assistive_device';
    extraMinutes?: number;
    scribeName?: string;
    assignedRoomId?: string;
    operationalInstructions?: string;
    medicalReferenceCode?: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  await assertStudentVisible(collegeId, input.studentId, scope);
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (['completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot update accommodations on a ${pinned.session.status} examination session`);
  }

  const existingAcc = await ExamAccommodation.findOne({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: input.studentId,
    arrangementType: input.arrangementType,
  }).lean();
  if (existingAcc && existingAcc.status === 'approved') {
    throw new AppError(409, 'Approved examination accommodation cannot be altered directly without new Principal approval');
  }

  if (input.assignedRoomId) {
    const rm = await ExamRoom.findOne({ _id: input.assignedRoomId, collegeId, status: 'active' }).lean();
    if (!rm) throw new AppError(400, 'Assigned examination room not found or inactive');
  }

  let doc: any;
  try {
    if (existingAcc) {
      doc = await ExamAccommodation.findOneAndUpdate(
        { _id: existingAcc._id, collegeId, status: { $ne: 'approved' } },
        {
          $set: {
            extraMinutes: input.extraMinutes,
            scribeName: input.scribeName,
            assignedRoomId: input.assignedRoomId ? new Types.ObjectId(input.assignedRoomId) : undefined,
            operationalInstructions: input.operationalInstructions,
            ...(input.medicalReferenceCode ? { medicalReferenceCode: input.medicalReferenceCode } : {}),
          },
        },
        { new: true },
      ).select('-medicalReferenceCode');
      if (!doc) {
        throw new AppError(409, 'Examination accommodation was approved concurrently; refresh and request Principal review');
      }
    } else {
      doc = await ExamAccommodation.findOneAndUpdate(
        {
          collegeId,
          examSessionId: pinned.session._id,
          studentId: input.studentId,
          arrangementType: input.arrangementType,
          status: { $ne: 'approved' },
        },
        {
          $set: {
            extraMinutes: input.extraMinutes,
            scribeName: input.scribeName,
            assignedRoomId: input.assignedRoomId ? new Types.ObjectId(input.assignedRoomId) : undefined,
            operationalInstructions: input.operationalInstructions,
            ...(input.medicalReferenceCode ? { medicalReferenceCode: input.medicalReferenceCode } : {}),
          },
          $setOnInsert: {
            collegeId,
            examSessionId: pinned.session._id,
            studentId: input.studentId,
            arrangementType: input.arrangementType,
            status: 'requested',
            requestedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          },
        },
        { upsert: true, new: true },
      ).select('-medicalReferenceCode');
    }
  } catch (err: any) {
    if (err instanceof AppError) throw err;
    if (err?.code === 11000 || err?.code === 11001) {
      throw new AppError(409, 'Accommodation changed or approved concurrently; refresh and retry');
    }
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamAccommodation',
    entityId: String(doc._id),
    entityName: `${input.arrangementType}-${input.studentId.slice(-6)}`,
    studentId: input.studentId as any,
    action: 'create',
    changes: [{ field: 'arrangementType', displayName: 'Arrangement', oldValue: null, newValue: input.arrangementType }],
    performedBy: actor.userName,
  });

  return doc;
}

export async function decideExamAccommodation(
  collegeId: string,
  accommodationId: string,
  input: { decision: 'approved' | 'rejected'; assignedRoomId?: string; reason?: string },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(accommodationId)) throw new AppError(400, 'Invalid accommodation identifier');
  const existing = await ExamAccommodation.findOne({ _id: accommodationId, collegeId });
  if (!existing) throw new AppError(404, 'Examination accommodation not found');
  await assertStudentVisible(collegeId, String(existing.studentId), scope);

  if (input.assignedRoomId) {
    const rm = await ExamRoom.findOne({ _id: input.assignedRoomId, collegeId, status: 'active' }).lean();
    if (!rm) throw new AppError(400, 'Assigned room is inactive or missing in institution');
    existing.assignedRoomId = rm._id as any;
  }

  const prevStatus = existing.status;
  const updatedAcc = await ExamAccommodation.findOneAndUpdate(
    { _id: accommodationId, collegeId, status: prevStatus },
    {
      $set: {
        ...(input.assignedRoomId ? { assignedRoomId: new Types.ObjectId(input.assignedRoomId) } : {}),
        status: input.decision,
        approvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        approvedAt: new Date(),
        decisionReason: input.reason,
      },
    },
    { new: true },
  ).select('-medicalReferenceCode');
  if (!updatedAcc) {
    throw new AppError(409, 'Accommodation status changed concurrently; refresh and retry');
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamAccommodation',
    entityId: String(updatedAcc._id),
    entityName: `${updatedAcc.arrangementType}-${String(updatedAcc.studentId).slice(-6)}`,
    studentId: updatedAcc.studentId as any,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Accommodation Decision', oldValue: prevStatus, newValue: input.decision },
      ...(input.reason ? [{ field: 'reason', displayName: 'Notes', oldValue: null, newValue: input.reason }] : []),
    ],
    performedBy: actor.userName,
  });

  return updatedAcc;
}
