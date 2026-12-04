import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { InvigilationRoster } from '../../models/academic-ops/InvigilationRoster';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { ExamCentreAllocation } from '../../models/academic-ops/ExamCentreAllocation';
import { ExamAttendance } from '../../models/academic-ops/ExamAttendance';
import { Course } from '../../models/academic-ops/Course';
import { Faculty } from '../../models/people/Faculty';
import { Employee } from '../../models/hr/Employee';
import { LeaveApplication } from '../../models/hr/LeaveApplication';
import { User } from '../../models/User';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertTimetableCourseScope } from './exam-timetable-service';

function toDateKey(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

function timesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && aEnd > bStart;
}

async function listUnavailableFacultyOnDate(collegeId: string, examDate: Date): Promise<Set<string>> {
  const dayKey = toDateKey(examDate);
  const dayStart = new Date(`${dayKey}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const overlappingLeaves = await LeaveApplication.find({
    collegeId,
    status: { $in: ['applied', 'pending', 'approved'] },
    fromDate: { $lt: dayEnd },
    toDate: { $gte: dayStart },
  })
    .select('employeeId')
    .lean();

  if (overlappingLeaves.length === 0) return new Set();
  const empIds = overlappingLeaves.map((l) => l.employeeId);
  const emps = await Employee.find({ collegeId, _id: { $in: empIds } }).select('personId').lean();
  const personIds = emps.map((e) => e.personId);
  if (personIds.length === 0) return new Set();

  const onLeaveFac = await Faculty.find({ collegeId, personId: { $in: personIds } }).select('_id').lean();
  return new Set(onLeaveFac.map((f) => String(f._id)));
}

async function listBusyFacultyInWindow(
  collegeId: string,
  examDate: Date,
  startTime: string,
  endTime: string,
  excludeScheduleId?: string,
): Promise<Set<string>> {
  const dayKey = toDateKey(examDate);
  const dayStart = new Date(`${dayKey}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const sameDayScheds = await ExamSchedule.find({
    collegeId,
    ...(excludeScheduleId ? { _id: { $ne: new Types.ObjectId(excludeScheduleId) } } : {}),
    date: { $gte: dayStart, $lt: dayEnd },
    status: { $ne: 'cancelled' },
  })
    .select('_id startTime endTime invigilatorIds')
    .lean();

  const overlappingSchedIds: Types.ObjectId[] = [];
  const busy = new Set<string>();
  for (const s of sameDayScheds) {
    if (!timesOverlap(startTime, endTime, s.startTime, s.endTime)) continue;
    overlappingSchedIds.push(s._id as Types.ObjectId);
    for (const fid of s.invigilatorIds ?? []) busy.add(String(fid));
  }

  if (overlappingSchedIds.length > 0) {
    const rosters = await InvigilationRoster.find({
      collegeId,
      examScheduleId: { $in: overlappingSchedIds },
    })
      .select('duties')
      .lean();
    for (const r of rosters) {
      for (const d of r.duties ?? []) {
        if (d.status !== 'replaced') busy.add(String(d.facultyId));
      }
    }
  }
  return busy;
}

export async function listSessionInvigilation(
  collegeId: string,
  params: { examSessionId?: string; examScheduleId?: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot view full invigilation rosters');
  const filter: Record<string, unknown> = { collegeId };
  if (params.examSessionId) {
    if (!Types.ObjectId.isValid(params.examSessionId)) throw new AppError(400, 'Invalid examSessionId');
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }
  if (params.examScheduleId) {
    if (!Types.ObjectId.isValid(params.examScheduleId)) throw new AppError(400, 'Invalid examScheduleId');
    filter.examScheduleId = new Types.ObjectId(params.examScheduleId);
  }

  if (scope?.departmentOnly) {
    if (!scope.departmentId) return { items: [] };
    const deptCourses = await Course.find({ collegeId, departmentId: scope.departmentId }).select('_id').lean();
    const deptScheds = await ExamSchedule.find({ collegeId, courseId: { $in: deptCourses.map((c) => c._id) } })
      .select('_id')
      .lean();
    filter.examScheduleId = params.examScheduleId
      ? deptScheds.some((s) => String(s._id) === params.examScheduleId)
        ? new Types.ObjectId(params.examScheduleId)
        : new Types.ObjectId()
      : { $in: deptScheds.map((s) => s._id) };
  }
  scopeNotApplicable(filter);

  const items = await InvigilationRoster.find(filter)
    .populate({
      path: 'examScheduleId',
      select: 'courseId date startTime endTime venue status',
      populate: { path: 'courseId', select: 'code name' },
    })
    .populate({
      path: 'duties.facultyId',
      select: 'employeeCode designation departmentId personId',
      populate: { path: 'personId', select: 'name' },
    })
    .populate({
      path: 'replacementHistory.oldFacultyId replacementHistory.newFacultyId',
      select: 'employeeCode personId',
      populate: { path: 'personId', select: 'name' },
    })
    .sort({ createdAt: -1 })
    .limit(500)
    .lean();

  return { items };
}

export async function generateSessionInvigilation(
  collegeId: string,
  input: { examSessionId: string; examScheduleId: string; maxDutiesPerFaculty?: number },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (['completed', 'archived', 'cancelled', 'draft'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot generate invigilation rosters for a ${pinned.session.status} session`);
  }
  if (scope?.departmentOnly && (!scope.departmentId || (pinned.session.departmentIds?.length && !pinned.session.departmentIds.some((d) => String(d) === scope.departmentId)))) {
    throw new AppError(403, 'Examination session belongs to another department');
  }
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId, examSessionId: pinned.session._id }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found in session');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!['approved', 'scheduled'].includes(sched.status)) {
    throw new AppError(409, `Schedule must be approved or published before assigning invigilators (current status: ${sched.status})`);
  }

  const existingPublished = await InvigilationRoster.exists({ collegeId, examScheduleId: sched._id, status: 'published' });
  if (existingPublished) {
    throw new AppError(409, 'Invigilation roster is already published; use individual duty replacement');
  }

  // Resolve rooms and invigilator counts from SeatingPlan -> CentreAllocation -> schedule venue
  const seatingPlans = await SeatingPlan.find({ collegeId, examScheduleId: sched._id }).lean();
  const roomReqs: Array<{ roomId?: Types.ObjectId; roomName: string; count: number }> = [];
  if (seatingPlans.length > 0) {
    const allocs = await ExamCentreAllocation.find({ collegeId, examSessionId: pinned.session._id, status: 'allocated' }).lean();
    const allocByRoom = new Map(allocs.map((a) => [String(a.examRoomId), a.invigilatorsRequired]));
    for (const sp of seatingPlans) {
      roomReqs.push({
        roomId: sp.roomId ? new Types.ObjectId(String(sp.roomId)) : undefined,
        roomName: sp.roomName,
        count: Math.max(1, (sp.roomId ? allocByRoom.get(String(sp.roomId)) : undefined) ?? 1),
      });
    }
  } else {
    roomReqs.push({
      roomId: sched.roomId ? new Types.ObjectId(String(sched.roomId)) : undefined,
      roomName: sched.venue || 'Main Exam Hall',
      count: 1,
    });
  }

  const totalNeeded = roomReqs.reduce((s, r) => s + r.count, 0);
  const [onLeave, busyInWindow, activeFaculty, sessionRosters] = await Promise.all([
    listUnavailableFacultyOnDate(collegeId, sched.date),
    listBusyFacultyInWindow(collegeId, sched.date, sched.startTime, sched.endTime, String(sched._id)),
    Faculty.find({ collegeId, status: 'active' }).select('_id employeeCode departmentId').lean(),
    InvigilationRoster.find({ collegeId, examSessionId: pinned.session._id, examScheduleId: { $ne: sched._id } }).select('duties').lean(),
  ]);

  const dutyLoad = new Map<string, number>();
  for (const r of sessionRosters) {
    for (const d of r.duties ?? []) {
      if (d.status !== 'replaced') {
        const fid = String(d.facultyId);
        dutyLoad.set(fid, (dutyLoad.get(fid) ?? 0) + 1);
      }
    }
  }

  const maxCap = input.maxDutiesPerFaculty ?? 4;
  const eligibleFaculty = activeFaculty
    .filter((f) => {
      const fid = String(f._id);
      if (onLeave.has(fid) || busyInWindow.has(fid)) return false;
      if ((dutyLoad.get(fid) ?? 0) >= maxCap) return false;
      return true;
    })
    .sort((a, b) => (dutyLoad.get(String(a._id)) ?? 0) - (dutyLoad.get(String(b._id)) ?? 0) || a.employeeCode.localeCompare(b.employeeCode));

  if (eligibleFaculty.length < totalNeeded) {
    throw new AppError(
      409,
      `Insufficient available faculty: need ${totalNeeded} invigilator(s), but only ${eligibleFaculty.length} active faculty are free of leave, time clashes, and duty caps`,
    );
  }

  const duties: any[] = [];
  let cursor = 0;
  for (const reqRoom of roomReqs) {
    for (let i = 0; i < reqRoom.count; i++) {
      const fac = eligibleFaculty[cursor++]!;
      duties.push({
        facultyId: fac._id,
        roomId: reqRoom.roomId,
        roomName: reqRoom.roomName,
        role: i === 0 ? 'chief' : 'assistant',
        status: 'assigned',
        assignedAt: new Date(),
      });
    }
  }

  await InvigilationRoster.deleteMany({ collegeId, examScheduleId: sched._id, status: 'draft' });
  let roster: any;
  try {
    roster = await InvigilationRoster.create({
      collegeId,
      examSessionId: pinned.session._id,
      examScheduleId: sched._id,
      duties,
      status: 'draft',
      revisionNumber: 1,
    });
  } catch (err: any) {
    if (err?.code === 11000 || err?.code === 11001) {
      throw new AppError(409, 'Invigilation roster changed concurrently; refresh and retry');
    }
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'InvigilationRoster',
    entityId: String(roster._id),
    entityName: `Roster-${pinned.session.code}`,
    action: 'create',
    changes: [{ field: 'dutiesCount', displayName: 'Assigned Duties', oldValue: 0, newValue: duties.length }],
    performedBy: actor.userName,
  });

  return roster;
}

export async function assignOrReplaceDuty(
  collegeId: string,
  input: {
    examScheduleId: string;
    roomName: string;
    oldFacultyId?: string;
    newFacultyId: string;
    role?: 'chief' | 'assistant' | 'flying_squad';
    reason: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!['approved', 'scheduled'].includes(sched.status)) {
    throw new AppError(409, `Invigilation duties require an approved or published schedule (current status: ${sched.status})`);
  }
  if (sched.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(sched.examSessionId));
    if (['completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
      throw new AppError(409, `Cannot modify invigilation duties on a ${pinned.session.status} examination session`);
    }
  }

  const newFac = await Faculty.findOne({ _id: input.newFacultyId, collegeId, status: 'active' }).lean();
  if (!newFac) throw new AppError(404, 'Target faculty member is inactive or does not belong to this institution');

  const [onLeave, busyInWindow] = await Promise.all([
    listUnavailableFacultyOnDate(collegeId, sched.date),
    listBusyFacultyInWindow(collegeId, sched.date, sched.startTime, sched.endTime, String(sched._id)),
  ]);
  if (onLeave.has(input.newFacultyId)) {
    throw new AppError(409, 'Selected faculty member has an active HR leave covering the exam date');
  }
  if (busyInWindow.has(input.newFacultyId)) {
    throw new AppError(409, 'Selected faculty member already has an overlapping invigilation duty in this time slot');
  }

  let roster = await InvigilationRoster.findOne({ collegeId, examScheduleId: sched._id });
  if (!roster) {
    try {
      roster = await InvigilationRoster.create({
        collegeId,
        examSessionId: sched.examSessionId,
        examScheduleId: sched._id,
        duties: [],
        status: 'draft',
        revisionNumber: 1,
      });
    } catch (err: any) {
      if (err?.code === 11000 || err?.code === 11001) {
        roster = await InvigilationRoster.findOne({ collegeId, examScheduleId: sched._id });
      } else {
        throw err;
      }
    }
    if (!roster) throw new AppError(409, 'Concurrent roster initialization conflict; retry');
  }
  const curRevision = roster.revisionNumber ?? 1;

  if (roster.duties.some((d) => String(d.facultyId) === input.newFacultyId && d.roomName === input.roomName && d.status !== 'replaced')) {
    throw new AppError(409, 'Faculty member is already assigned to this room');
  }

  if (input.oldFacultyId) {
    const idx = roster.duties.findIndex((d) => String(d.facultyId) === input.oldFacultyId && d.roomName === input.roomName);
    if (idx < 0) throw new AppError(404, 'Existing duty assignment not found for replacement');
    const oldDuty = roster.duties[idx]!;
    roster.replacementHistory = roster.replacementHistory ?? [];
    roster.replacementHistory.push({
      oldFacultyId: oldDuty.facultyId,
      newFacultyId: newFac._id as any,
      roomName: input.roomName,
      role: input.role ?? oldDuty.role,
      reason: input.reason,
      actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      actorName: actor.userName,
      at: new Date(),
    });
    roster.duties[idx] = {
      facultyId: newFac._id as any,
      roomId: oldDuty.roomId,
      roomName: input.roomName,
      role: (input.role ?? oldDuty.role) as any,
      status: 'assigned',
      assignedAt: new Date(),
    };
  } else {
    roster.duties.push({
      facultyId: newFac._id as any,
      roomName: input.roomName,
      role: (input.role ?? 'assistant') as any,
      status: 'assigned',
      assignedAt: new Date(),
    });
  }

  const savedRoster = await InvigilationRoster.findOneAndUpdate(
    { _id: roster._id, collegeId, revisionNumber: curRevision },
    {
      $set: {
        duties: roster.duties,
        replacementHistory: roster.replacementHistory ?? [],
      },
      $inc: { revisionNumber: 1 },
    },
    { new: true },
  );
  if (!savedRoster) {
    throw new AppError(409, 'Invigilation roster changed concurrently; refresh and retry');
  }

  if (savedRoster.status === 'published') {
    await ExamSchedule.updateOne(
      { _id: sched._id, collegeId },
      { $set: { invigilatorIds: Array.from(new Set(savedRoster.duties.map((d) => d.facultyId))) } },
    );
  }

  await createAuditLog({
    collegeId,
    entityType: 'InvigilationRoster',
    entityId: String(savedRoster._id),
    entityName: `Roster-${String(savedRoster._id).slice(-6)}`,
    action: 'update',
    changes: [{ field: 'reason', displayName: 'Duty Change', oldValue: input.oldFacultyId ?? null, newValue: `${input.newFacultyId} (${input.reason})` }],
    performedBy: actor.userName,
  });

  return savedRoster;
}

export async function publishInvigilationRoster(
  collegeId: string,
  rosterId: string,
  _input: { notifyFaculty?: boolean; reason?: string },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(rosterId)) throw new AppError(400, 'Invalid roster identifier');
  const existing = await InvigilationRoster.findOne({ _id: rosterId, collegeId });
  if (!existing) throw new AppError(404, 'Invigilation roster not found');
  const sched = await ExamSchedule.findOne({ _id: existing.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Linked schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!['approved', 'scheduled'].includes(sched.status)) {
    throw new AppError(409, `Cannot publish invigilation roster for ${sched.status} schedule`);
  }
  if (existing.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(existing.examSessionId));
    if (['completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
      throw new AppError(409, `Cannot publish invigilation roster on a ${pinned.session.status} session`);
    }
  }

  if (existing.duties.length === 0) throw new AppError(409, 'Cannot publish an empty invigilation roster');
  if (existing.status === 'published') return existing;

  // Final overlap/leave validation right before publish
  const [onLeave, busyInWindow] = await Promise.all([
    listUnavailableFacultyOnDate(collegeId, sched.date),
    listBusyFacultyInWindow(collegeId, sched.date, sched.startTime, sched.endTime, String(sched._id)),
  ]);
  for (const d of existing.duties) {
    if (onLeave.has(String(d.facultyId))) throw new AppError(409, 'Roster contains faculty with active leave on exam date');
    if (busyInWindow.has(String(d.facultyId))) throw new AppError(409, 'Roster contains faculty with an overlapping exam duty');
  }

  const updated = await InvigilationRoster.findOneAndUpdate(
    { _id: rosterId, collegeId, status: 'draft', revisionNumber: existing.revisionNumber ?? 1 },
    {
      $set: {
        status: 'published',
        publishedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        publishedAt: new Date(),
      },
      $inc: { revisionNumber: 1 },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Invigilation roster changed concurrently');

  await ExamSchedule.updateOne(
    { _id: sched._id, collegeId },
    { $set: { invigilatorIds: Array.from(new Set(updated.duties.map((d) => d.facultyId))) } },
  );

  await createAuditLog({
    collegeId,
    entityType: 'InvigilationRoster',
    entityId: String(updated._id),
    entityName: `Roster-${String(updated._id).slice(-6)}`,
    action: 'publish',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'draft', newValue: 'published' }],
    performedBy: actor.userName,
  });

  return updated;
}

/**
 * Narrow faculty self-duty entry point outside the Examination Branch Admin UI.
 * Resolves ONLY the caller's linked Faculty record via User.personId and returns published duties
 * assigned to that faculty member along with attendance status. Never leaks other faculty or full rosters.
 */
export async function listMyFacultyDuties(collegeId: string, userId: string) {
  const user = await User.findOne({ _id: userId, collegeId }).select('personId').lean();
  if (!user?.personId) return { faculty: null, items: [] };

  const faculty = await Faculty.findOne({ collegeId, personId: user.personId })
    .select('_id employeeCode designation departmentId')
    .lean();
  if (!faculty) return { faculty: null, items: [] };

  const rosters = await InvigilationRoster.find({
    collegeId,
    status: 'published',
    'duties.facultyId': faculty._id,
  })
    .populate({
      path: 'examScheduleId',
      select: 'examSessionId courseId date startTime endTime venue status',
      populate: [
        { path: 'courseId', select: 'code name' },
        { path: 'examSessionId', select: 'code name examType' },
      ],
    })
    .lean();

  const schedIds = rosters.map((r: any) => r.examScheduleId?._id).filter(Boolean);
  const attendanceDocs = schedIds.length
    ? await ExamAttendance.find({ collegeId, examScheduleId: { $in: schedIds } })
        .select('examScheduleId finalized records')
        .lean()
    : [];
  const attBySched = new Map(attendanceDocs.map((a) => [String(a.examScheduleId), a]));

  const items: any[] = [];
  for (const r of rosters as any[]) {
    const sched = r.examScheduleId;
    if (!sched || sched.status === 'cancelled') continue;
    const myDuties = (r.duties ?? []).filter((d: any) => String(d.facultyId) === String(faculty._id) && d.status !== 'replaced');
    const att = attBySched.get(String(sched._id));
    for (const d of myDuties) {
      items.push({
        rosterId: String(r._id),
        examSession: sched.examSessionId,
        examScheduleId: String(sched._id),
        course: sched.courseId,
        date: sched.date,
        startTime: sched.startTime,
        endTime: sched.endTime,
        roomName: d.roomName,
        role: d.role,
        dutyStatus: d.status ?? 'assigned',
        attendanceFinalized: Boolean(att?.finalized),
        attendanceMarkedCount: att?.records?.length ?? 0,
      });
    }
  }

  items.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  return { faculty: { _id: String(faculty._id), employeeCode: faculty.employeeCode, designation: faculty.designation }, items };
}
