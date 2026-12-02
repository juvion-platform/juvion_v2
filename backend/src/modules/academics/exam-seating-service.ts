import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { PdfRenderer } from '../../shared/pdf/PdfRenderer';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { ExamCentreTemplate } from '../../models/academic-ops/ExamCentreTemplate';
import { ExamCentreAllocation } from '../../models/academic-ops/ExamCentreAllocation';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { ExamAccommodation } from '../../models/academic-ops/ExamAccommodation';
import { Course } from '../../models/academic-ops/Course';
import { College } from '../../models/College';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertTimetableCourseScope } from './exam-timetable-service';

function csvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toDateKey(d: Date | string): string {
  return new Date(d).toISOString().slice(0, 10);
}

function timesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && aEnd > bStart;
}

async function assertSessionScope(collegeId: string, examSessionId: string, scope?: AuthScope) {
  if (!Types.ObjectId.isValid(examSessionId)) throw new AppError(400, 'Invalid examSessionId');
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  if (scope?.departmentOnly) {
    if (
      !scope.departmentId ||
      (pinned.session.departmentIds?.length && !pinned.session.departmentIds.some((d) => String(d) === scope.departmentId))
    ) {
      throw new AppError(403, 'Examination session belongs to another department');
    }
  }
  return pinned;
}

function assertSessionOperational(status: string, actionLabel: string) {
  if (['completed', 'archived', 'cancelled'].includes(status)) {
    throw new AppError(409, `Cannot ${actionLabel} on a ${status} examination session`);
  }
}

function isDuplicateKeyError(err: any): boolean {
  return Boolean(err && (err.code === 11000 || err.code === 11001));
}

export async function listSessionCentres(collegeId: string, examSessionId: string, scope?: AuthScope) {
  await assertSessionScope(collegeId, examSessionId, scope);
  const [allocations, activeRooms, templates] = await Promise.all([
    ExamCentreAllocation.find({ collegeId, examSessionId, status: 'allocated' })
      .populate('examRoomId', 'code name building floor capacity layout approvedFor status')
      .populate('centreTemplateId', 'code name')
      .sort({ createdAt: 1 })
      .lean(),
    ExamRoom.find({ collegeId, status: 'active' }).sort({ code: 1 }).lean(),
    ExamCentreTemplate.find({ collegeId, status: 'active' }).sort({ code: 1 }).lean(),
  ]);
  return { allocations, availableRooms: activeRooms, templates };
}

export async function allocateSessionCentres(
  collegeId: string,
  input: {
    examSessionId: string;
    centreTemplateId?: string;
    allocations?: Array<{
      examRoomId: string;
      allocatedCapacity?: number;
      invigilatorsRequired?: number;
      accessible?: boolean;
      accessibilityNotes?: string;
    }>;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot allocate examination centres');
  const pinned = await assertSessionScope(collegeId, input.examSessionId, scope);
  assertSessionOperational(pinned.session.status, 'allocate examination centres');

  const requested: Array<{
    examRoomId: string;
    centreTemplateId?: string;
    allocatedCapacity?: number;
    invigilatorsRequired?: number;
    accessible?: boolean;
    accessibilityNotes?: string;
  }> = [];

  if (input.centreTemplateId) {
    const tpl = await ExamCentreTemplate.findOne({ _id: input.centreTemplateId, collegeId, status: 'active' }).lean();
    if (!tpl) throw new AppError(404, 'Centre template not found in institution');
    for (const r of tpl.rooms ?? []) {
      requested.push({
        examRoomId: String(r.examRoomId),
        centreTemplateId: String(tpl._id),
        allocatedCapacity: r.capacityOverride,
        invigilatorsRequired: r.invigilatorCount,
      });
    }
  }

  for (const a of input.allocations ?? []) {
    requested.push(a);
  }
  if (requested.length === 0) {
    throw new AppError(400, 'Select at least one examination room or centre template');
  }

  // Pre-validate all rooms and capacities atomically before persisting any allocation
  const roomIds = Array.from(new Set(requested.map((r) => r.examRoomId)));
  const roomDocs = await ExamRoom.find({ _id: { $in: roomIds }, collegeId }).lean();
  const roomById = new Map(roomDocs.map((r) => [String(r._id), r]));
  const prepared = requested.map((item) => {
    const room = roomById.get(String(item.examRoomId));
    if (!room || room.status !== 'active') {
      throw new AppError(400, 'Selected examination room is inactive or does not belong to this institution');
    }
    const cap = item.allocatedCapacity ?? room.capacity;
    if (cap > room.capacity) {
      throw new AppError(400, `Allocated capacity (${cap}) cannot exceed room ${room.code} physical capacity (${room.capacity})`);
    }
    return {
      item,
      room,
      cap,
      isGroundOrLift: item.accessible ?? ((room.floor ?? 0) === 0),
    };
  });

  const saved: any[] = [];
  for (const { item, room, cap, isGroundOrLift } of prepared) {
    try {
      const doc = await ExamCentreAllocation.findOneAndUpdate(
        { collegeId, examSessionId: pinned.session._id, examRoomId: room._id, status: 'allocated' },
        {
          $set: {
            allocatedCapacity: cap,
            invigilatorsRequired: item.invigilatorsRequired ?? 1,
            accessible: isGroundOrLift,
            accessibilityNotes: item.accessibilityNotes,
            ...(item.centreTemplateId ? { centreTemplateId: new Types.ObjectId(item.centreTemplateId) } : {}),
            allocatedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          },
          $setOnInsert: {
            collegeId,
            examSessionId: pinned.session._id,
            examRoomId: room._id,
            status: 'allocated',
          },
        },
        { upsert: true, new: true },
      );
      saved.push(doc);
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        throw new AppError(409, `Concurrent centre allocation conflict for room ${room.code}; please retry`);
      }
      throw err;
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSession',
    entityId: String(pinned.session._id),
    entityName: `${pinned.session.code} Centre Allocations`,
    action: 'update',
    changes: [{ field: 'centreCount', displayName: 'Allocated Rooms', oldValue: null, newValue: saved.length }],
    performedBy: actor.userName,
  });

  return { allocatedCount: saved.length, allocations: saved };
}

export async function releaseSessionCentre(
  collegeId: string,
  allocationId: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(allocationId)) throw new AppError(400, 'Invalid allocation identifier');
  const alloc = await ExamCentreAllocation.findOne({ _id: allocationId, collegeId, status: 'allocated' });
  if (!alloc) throw new AppError(404, 'Centre allocation not found');
  const pinned = await assertSessionScope(collegeId, String(alloc.examSessionId), scope);
  assertSessionOperational(pinned.session.status, 'release centre allocation');

  const inUse = await SeatingPlan.exists({
    collegeId,
    examSessionId: alloc.examSessionId,
    roomId: alloc.examRoomId,
  });
  if (inUse) {
    throw new AppError(409, 'Room is referenced by an existing seating plan in this session; delete draft plans first');
  }

  alloc.status = 'released';
  alloc.releasedAt = new Date();
  await alloc.save();

  await createAuditLog({
    collegeId,
    entityType: 'ExamCentreAllocation',
    entityId: String(alloc._id),
    entityName: `Centre-${String(alloc._id).slice(-6)}`,
    action: 'delete',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'allocated', newValue: 'released' }],
    performedBy: actor.userName,
  });

  return { released: true };
}

export async function listSessionSeatingPlans(
  collegeId: string,
  params: { examSessionId?: string; examScheduleId?: string },
  scope?: AuthScope,
): Promise<{ items: any[] }> {
  if (scope?.selfOnly && !scope.studentId) return { items: [] };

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
    const deptScheds = await ExamSchedule.find({
      collegeId,
      courseId: { $in: deptCourses.map((c) => c._id) },
    })
      .select('_id')
      .lean();
    filter.examScheduleId = params.examScheduleId
      ? deptScheds.some((s) => String(s._id) === params.examScheduleId)
        ? new Types.ObjectId(params.examScheduleId)
        : new Types.ObjectId()
      : { $in: deptScheds.map((s) => s._id) };
  }

  if (scope?.selfOnly) {
    filter.status = 'published';
    filter['assignments.studentId'] = new Types.ObjectId(scope.studentId!);
  }
  scopeNotApplicable(filter);

  const rows = await SeatingPlan.find(filter)
    .populate({
      path: 'examScheduleId',
      select: 'courseId date startTime endTime venue status',
      populate: { path: 'courseId', select: 'code name' },
    })
    .populate('roomId', 'code name building floor capacity layout')
    .populate('assignments.studentId', 'rollNumber registrationNumber personId')
    .sort({ createdAt: 1, roomName: 1 })
    .limit(500)
    .lean();

  if (scope?.selfOnly && scope.studentId) {
    return {
      items: rows.map((row) => ({
        ...row,
        assignments: (row.assignments ?? []).filter((a: any) => String(a.studentId?._id ?? a.studentId) === scope.studentId),
      })),
    };
  }
  return { items: rows };
}

export async function generateSessionSeatingPlan(
  collegeId: string,
  input: {
    examSessionId: string;
    examScheduleId: string;
    roomIds?: string[];
    respectAccommodations?: boolean;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const pinned = await assertSessionScope(collegeId, input.examSessionId, scope);
  assertSessionOperational(pinned.session.status, 'generate seating plans');
  if (pinned.session.status === 'draft') {
    throw new AppError(409, 'Open registration and publish exam timetables before generating seating plans');
  }
  const sched = await ExamSchedule.findOne({ _id: input.examScheduleId, collegeId, examSessionId: pinned.session._id }).lean();
  if (!sched) throw new AppError(404, 'Scheduled exam not found in this session');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);

  if (!['approved', 'scheduled'].includes(sched.status)) {
    throw new AppError(409, `Seating requires an approved or published exam schedule (current status: ${sched.status})`);
  }

  // Prevent regenerating over an already finalized/published plan cleanly
  const existingPublished = await SeatingPlan.exists({
    collegeId,
    examScheduleId: sched._id,
    status: 'published',
  });
  if (existingPublished) {
    throw new AppError(409, 'Published seating plans already exist for this schedule; swap seats individually or cancel revision');
  }

  // Only approved & eligible registrations for (collegeId, session, courseId)
  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId: pinned.session._id,
    courseId: sched.courseId,
    status: 'approved',
    isEligible: true,
  })
    .populate('studentId', 'rollNumber registrationNumber')
    .sort({ _id: 1 })
    .lean();

  if (regs.length === 0) {
    throw new AppError(400, 'No approved eligible students are registered for this scheduled exam');
  }

  // Determine rooms from explicit roomIds -> session allocations -> schedule room
  let roomDefs: Array<{ room: any; maxCap: number; accessible: boolean }> = [];
  if (input.roomIds && input.roomIds.length > 0) {
    const rooms = await ExamRoom.find({ _id: { $in: input.roomIds }, collegeId, status: 'active' }).lean();
    if (rooms.length !== input.roomIds.length) {
      throw new AppError(400, 'One or more selected examination rooms were not found or are inactive');
    }
    roomDefs = rooms.map((r) => ({ room: r, maxCap: r.capacity, accessible: (r.floor ?? 0) === 0 }));
  } else {
    const allocs = await ExamCentreAllocation.find({ collegeId, examSessionId: pinned.session._id, status: 'allocated' })
      .populate('examRoomId')
      .lean();
    for (const a of allocs) {
      const r: any = a.examRoomId;
      if (r && r.status === 'active') {
        roomDefs.push({
          room: r,
          maxCap: Math.min(r.capacity, a.allocatedCapacity),
          accessible: a.accessible || (r.floor ?? 0) === 0,
        });
      }
    }
    if (roomDefs.length === 0 && sched.roomId) {
      const r = await ExamRoom.findOne({ _id: sched.roomId, collegeId, status: 'active' }).lean();
      if (r) roomDefs.push({ room: r, maxCap: r.capacity, accessible: (r.floor ?? 0) === 0 });
    }
  }

  if (roomDefs.length === 0) {
    throw new AppError(400, 'No active examination rooms allocated for this session or schedule');
  }

  // Check room availability against other overlapping schedules on the same date
  const dateKey = toDateKey(sched.date);
  const dayStart = new Date(`${dateKey}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const otherSchedules = await ExamSchedule.find({
    collegeId,
    _id: { $ne: sched._id },
    date: { $gte: dayStart, $lt: dayEnd },
    status: { $ne: 'cancelled' },
  })
    .select('_id startTime endTime')
    .lean();

  const overlappingSchedIds = otherSchedules
    .filter((o) => timesOverlap(sched.startTime, sched.endTime, o.startTime, o.endTime))
    .map((o) => o._id);

  if (overlappingSchedIds.length > 0) {
    const busyRoomIds = new Set(
      (
        await SeatingPlan.find({
          collegeId,
          examScheduleId: { $in: overlappingSchedIds },
        })
          .select('roomId')
          .lean()
      ).map((sp) => String(sp.roomId)),
    );
    const conflictRooms = roomDefs.filter((d) => busyRoomIds.has(String(d.room._id)));
    if (conflictRooms.length === roomDefs.length) {
      throw new AppError(409, 'All allocated examination rooms are occupied by overlapping exams in this slot');
    }
    roomDefs = roomDefs.filter((d) => !busyRoomIds.has(String(d.room._id)));
  }

  // Load approved operational accommodations (strictly omitting medicalReferenceCode)
  const accList = input.respectAccommodations
    ? await ExamAccommodation.find({
        collegeId,
        examSessionId: pinned.session._id,
        studentId: { $in: regs.map((r: any) => r.studentId?._id ?? r.studentId) },
        status: 'approved',
      })
        .select('studentId arrangementType assignedRoomId extraMinutes')
        .lean()
    : [];

  const accByStudent = new Map<string, any[]>();
  for (const a of accList) {
    const sid = String(a.studentId);
    const arr = accByStudent.get(sid) ?? [];
    arr.push(a);
    accByStudent.set(sid, arr);
  }

  // Prioritize accessible rooms first & place students needing ground_floor/separate_room first
  roomDefs.sort((a, b) => Number(b.accessible) - Number(a.accessible) || String(a.room.code).localeCompare(String(b.room.code)));

  const sortedRegs = [...regs].sort((a: any, b: any) => {
    const aAcc = accByStudent.has(String(a.studentId?._id ?? a.studentId)) ? 0 : 1;
    const bAcc = accByStudent.has(String(b.studentId?._id ?? b.studentId)) ? 0 : 1;
    if (aAcc !== bAcc) return aAcc - bAcc;
    return String(a.studentId?.rollNumber ?? a._id).localeCompare(String(b.studentId?.rollNumber ?? b._id));
  });

  // Replace existing draft seating plans atomically
  await SeatingPlan.deleteMany({ collegeId, examScheduleId: sched._id, status: 'draft' });

  const draftPayloads: Array<Record<string, unknown>> = [];
  let cursor = 0;

  for (const def of roomDefs) {
    if (cursor >= sortedRegs.length) break;
    const rowsCount = Math.max(1, Number(def.room.layout?.rows ?? Math.ceil(Math.sqrt(def.maxCap))));
    const colsCount = Math.max(1, Number(def.room.layout?.cols ?? Math.ceil(def.maxCap / rowsCount)));
    const assignments: any[] = [];

    for (let r = 1; r <= rowsCount && assignments.length < def.maxCap && cursor < sortedRegs.length; r++) {
      for (let c = 1; c <= colsCount && assignments.length < def.maxCap && cursor < sortedRegs.length; c++) {
        const reg: any = sortedRegs[cursor++]!;
        const stuId = reg.studentId?._id ?? reg.studentId;
        const acc = accByStudent.get(String(stuId)) ?? [];
        assignments.push({
          seatNumber: `${def.room.code}-R${r}C${c}`,
          row: r,
          col: c,
          studentId: stuId,
          studentCode: reg.studentId?.rollNumber ?? reg.studentId?.registrationNumber ?? undefined,
          examRegistrationId: reg._id,
          accommodationApplied: acc.length ? acc.map((x) => x.arrangementType).join(', ') : undefined,
        });
      }
    }

    draftPayloads.push({
      collegeId,
      examSessionId: pinned.session._id,
      examScheduleId: sched._id,
      roomId: def.room._id,
      roomName: `${def.room.code} — ${def.room.name}`,
      capacity: def.maxCap,
      layout: { rows: rowsCount, cols: colsCount },
      assignments,
      status: 'draft',
      revisionNumber: 1,
    });
  }

  // Compute remaining shortage AFTER all rooms are filled so multi-room plans share exact total shortage
  const unassignedCount = Math.max(0, sortedRegs.length - cursor);
  const totalAssigned = cursor;
  const plans: any[] = [];
  for (const payload of draftPayloads) {
    try {
      plans.push(await SeatingPlan.create({ ...payload, shortageCount: unassignedCount }));
    } catch (err: any) {
      if (isDuplicateKeyError(err)) {
        throw new AppError(409, 'Concurrent seating plan generation or published room conflict detected; refresh and retry');
      }
      throw err;
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'SeatingPlan',
    entityId: String(sched._id),
    entityName: `Seating-${pinned.session.code}`,
    action: 'create',
    changes: [
      { field: 'totalAssigned', displayName: 'Seated Students', oldValue: 0, newValue: totalAssigned },
      { field: 'unassignedCount', displayName: 'Capacity Shortage', oldValue: 0, newValue: unassignedCount },
    ],
    performedBy: actor.userName,
  });

  return {
    examScheduleId: String(sched._id),
    totalEligibleStudents: sortedRegs.length,
    totalAssigned,
    unassignedCount,
    plans,
  };
}

export async function swapSeatingAssignments(
  collegeId: string,
  input: { fromPlanId: string; fromSeatNumber: string; toPlanId: string; toSeatNumber: string; reason: string },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const [fromPlan, toPlan] = await Promise.all([
    SeatingPlan.findOne({ _id: input.fromPlanId, collegeId }),
    SeatingPlan.findOne({ _id: input.toPlanId, collegeId }),
  ]);
  if (!fromPlan || !toPlan) throw new AppError(404, 'Seating plan not found');
  if (String(fromPlan.examScheduleId) !== String(toPlan.examScheduleId)) {
    throw new AppError(400, 'Seats can only be swapped within the same scheduled exam');
  }
  const sched = await ExamSchedule.findOne({ _id: fromPlan.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (fromPlan.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(fromPlan.examSessionId));
    assertSessionOperational(pinned.session.status, 'swap seating assignments');
  }

  if (fromPlan.status === 'published' || toPlan.status === 'published') {
    throw new AppError(409, 'Finalized seating plans cannot be swapped without creating a revision');
  }

  const fromIdx = fromPlan.assignments.findIndex((a) => a.seatNumber === input.fromSeatNumber);
  const targetPlan = String(fromPlan._id) === String(toPlan._id) ? fromPlan : toPlan;
  const toIdx = targetPlan.assignments.findIndex((a) => a.seatNumber === input.toSeatNumber);
  if (fromIdx < 0 || toIdx < 0) {
    throw new AppError(404, 'One or both seat numbers do not exist in the selected plans');
  }

  const origFromAssignments = fromPlan.assignments.map((x) => ({ ...(x as any).toObject?.() ?? x }));
  const fromRev = fromPlan.revisionNumber ?? 1;
  const targetRev = targetPlan.revisionNumber ?? 1;

  const a = fromPlan.assignments[fromIdx]!;
  const b = targetPlan.assignments[toIdx]!;
  const swapFields = {
    studentId: b.studentId,
    studentCode: b.studentCode,
    examRegistrationId: b.examRegistrationId,
    accommodationApplied: b.accommodationApplied,
  };
  b.studentId = a.studentId;
  b.studentCode = a.studentCode;
  b.examRegistrationId = a.examRegistrationId;
  b.accommodationApplied = a.accommodationApplied;
  a.studentId = swapFields.studentId;
  a.studentCode = swapFields.studentCode;
  a.examRegistrationId = swapFields.examRegistrationId;
  a.accommodationApplied = swapFields.accommodationApplied;

  const updatedFrom = await SeatingPlan.findOneAndUpdate(
    { _id: fromPlan._id, collegeId, status: 'draft', revisionNumber: fromRev },
    { $set: { assignments: fromPlan.assignments }, $inc: { revisionNumber: 1 } },
    { new: true },
  );
  if (!updatedFrom) throw new AppError(409, 'Source seating plan changed concurrently; refresh and retry');

  if (targetPlan !== fromPlan) {
    const updatedTarget = await SeatingPlan.findOneAndUpdate(
      { _id: targetPlan._id, collegeId, status: 'draft', revisionNumber: targetRev },
      { $set: { assignments: targetPlan.assignments }, $inc: { revisionNumber: 1 } },
      { new: true },
    );
    if (!updatedTarget) {
      await SeatingPlan.updateOne(
        { _id: fromPlan._id, collegeId, revisionNumber: fromRev + 1 },
        { $set: { assignments: origFromAssignments, revisionNumber: fromRev } },
      );
      throw new AppError(409, 'Destination seating plan changed concurrently; swap rolled back');
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'SeatingPlan',
    entityId: String(fromPlan._id),
    entityName: `SeatSwap-${input.fromSeatNumber}<->${input.toSeatNumber}`,
    action: 'update',
    changes: [{ field: 'reason', displayName: 'Swap Reason', oldValue: null, newValue: input.reason }],
    performedBy: actor.userName,
  });

  return { swapped: true, fromSeatNumber: input.fromSeatNumber, toSeatNumber: input.toSeatNumber };
}

export async function finalizeSeatingPlan(
  collegeId: string,
  planId: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(planId)) throw new AppError(400, 'Invalid seating plan identifier');
  const existing = await SeatingPlan.findOne({ _id: planId, collegeId });
  if (!existing) throw new AppError(404, 'Seating plan not found');

  const sched = await ExamSchedule.findOne({ _id: existing.examScheduleId, collegeId }).lean();
  if (!sched) throw new AppError(404, 'Linked schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (existing.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(existing.examSessionId));
    assertSessionOperational(pinned.session.status, 'finalize seating plan');
  }

  if (existing.status === 'published') return existing;
  if (!existing.assignments || existing.assignments.length === 0) {
    throw new AppError(409, 'Cannot finalize an empty seating plan');
  }
  if ((existing.shortageCount ?? 0) > 0) {
    throw new AppError(409, `Cannot finalize seating while ${existing.shortageCount} eligible students remain unassigned`);
  }

  const updated = await SeatingPlan.findOneAndUpdate(
    { _id: planId, collegeId, status: 'draft', revisionNumber: existing.revisionNumber ?? 1 },
    {
      $set: {
        status: 'published',
        finalizedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        finalizedAt: new Date(),
      },
      $inc: { revisionNumber: 1 },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Seating plan changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'SeatingPlan',
    entityId: String(updated._id),
    entityName: updated.roomName,
    action: 'publish',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'draft', newValue: 'published' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function exportSeatingPlanPdf(collegeId: string, examScheduleId: string, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(examScheduleId)) throw new AppError(400, 'Invalid examScheduleId');
  const sched: any = await ExamSchedule.findOne({ _id: examScheduleId, collegeId })
    .populate('courseId', 'code name')
    .populate('examSessionId', 'code name')
    .lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId?._id ?? sched.courseId, scope);

  const plans = await SeatingPlan.find({ collegeId, examScheduleId })
    .populate('assignments.studentId', 'rollNumber registrationNumber')
    .sort({ roomName: 1 })
    .lean();
  if (plans.length === 0) throw new AppError(404, 'No seating plans generated for this schedule');

  const college = await College.findById(collegeId).select('name').lean();
  const renderer = new PdfRenderer()
    .header({
      title: `${college?.name ?? 'Examination Branch'} — Seating Arrangement`,
      subtitle: `${sched.examSessionId?.code ?? ''} | ${sched.courseId?.code ?? ''} ${sched.courseId?.name ?? ''} | ${toDateKey(sched.date)} (${sched.startTime}–${sched.endTime})`,
    });

  for (const p of plans) {
    renderer.table({
      title: `${p.roomName} (${p.assignments.length}/${p.capacity} seats, ${p.status.toUpperCase()})`,
      headers: ['Seat #', 'Row', 'Col', 'Roll / Reg No.', 'Arrangement'],
      rows: p.assignments.map((a: any) => [
        a.seatNumber,
        a.row ?? '-',
        a.col ?? '-',
        a.studentCode ?? a.studentId?.rollNumber ?? a.studentId?.registrationNumber ?? String(a.studentId),
        a.accommodationApplied ?? 'Standard',
      ]),
    });
  }
  renderer.footer({
    left: `Session: ${sched.examSessionId?.code ?? 'N/A'}`,
    center: 'Examination Branch Operations',
    right: `Generated ${toDateKey(new Date())}`,
  });

  return {
    buffer: await renderer.build(),
    filename: `seating-${sched.courseId?.code ?? 'exam'}-${toDateKey(sched.date)}.pdf`,
  };
}

export async function exportSeatingPlanCsv(collegeId: string, examScheduleId: string, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(examScheduleId)) throw new AppError(400, 'Invalid examScheduleId');
  const sched: any = await ExamSchedule.findOne({ _id: examScheduleId, collegeId }).populate('courseId', 'code name').lean();
  if (!sched) throw new AppError(404, 'Schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId?._id ?? sched.courseId, scope);

  const plans = await SeatingPlan.find({ collegeId, examScheduleId })
    .populate('assignments.studentId', 'rollNumber registrationNumber')
    .sort({ roomName: 1 })
    .lean();

  const lines = ['Room,Seat Number,Row,Col,Roll Number,Accommodation,Status'];
  for (const p of plans) {
    for (const a of p.assignments as any[]) {
      lines.push(
        [
          csvCell(p.roomName),
          csvCell(a.seatNumber),
          csvCell(a.row ?? ''),
          csvCell(a.col ?? ''),
          csvCell(a.studentCode ?? a.studentId?.rollNumber ?? a.studentId?.registrationNumber ?? ''),
          csvCell(a.accommodationApplied ?? 'Standard'),
          csvCell(p.status),
        ].join(','),
      );
    }
  }
  return {
    csv: lines.join('\n'),
    filename: `seating-${sched.courseId?.code ?? 'exam'}-${toDateKey(sched.date)}.csv`,
  };
}
