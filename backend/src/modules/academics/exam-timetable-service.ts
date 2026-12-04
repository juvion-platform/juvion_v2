import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { scopeNotApplicable } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { PdfRenderer } from '../../shared/pdf/PdfRenderer';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamTimetableReservation, ITimetableReservationEntry } from '../../models/academic-ops/ExamTimetableReservation';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { Course } from '../../models/academic-ops/Course';
import { Semester } from '../../models/academic-structure/Semester';
import { Faculty } from '../../models/people/Faculty';
import { College } from '../../models/College';
import { ExamNotification } from '../../models/academic-ops/ExamNotification';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { assertCollegeRef, assertCollegeRefs } from './exam-refs';

export async function assertTimetableCourseScope(collegeId: string, courseId: unknown, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot change timetables');
  if (scope?.departmentOnly && (!scope.departmentId || !await Course.exists({ collegeId, _id: courseId, departmentId: scope.departmentId }))) {
    throw new AppError(404, 'Course not found in your department');
  }
}

function toDateKey(d: Date | string): string {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) throw new AppError(400, 'Invalid date');
  return dt.toISOString().slice(0, 10);
}

function timesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && aEnd > bStart;
}

function assertWithinSessionDates(session: any, dateObj: Date) {
  const dayKey = toDateKey(dateObj);
  const startKey = toDateKey(session.examStartDate);
  const endKey = toDateKey(session.examEndDate);
  if (dayKey < startKey || dayKey > endKey) {
    throw new AppError(
      400,
      `Exam date ${dayKey} must fall within session period (${startKey} to ${endKey})`,
    );
  }
}

async function resolveSessionCourseStudents(collegeId: string, examSessionId: Types.ObjectId, courseId: Types.ObjectId) {
  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId,
    courseId,
    status: { $nin: ['rejected', 'cancelled'] },
  })
    .select('studentId')
    .lean();
  return Array.from(new Set(regs.map((r) => String(r.studentId)))).map((id) => new Types.ObjectId(id));
}

function detectConflictsAgainstEntries(
  candidate: ITimetableReservationEntry,
  existingEntries: ITimetableReservationEntry[],
): string | null {
  const candStudents = new Set(candidate.studentIds.map(String));
  const candFaculty = new Set(candidate.facultyIds.map(String));

  for (const ex of existingEntries) {
    if (String(ex.examScheduleId) === String(candidate.examScheduleId)) continue;
    if (!timesOverlap(candidate.startTime, candidate.endTime, ex.startTime, ex.endTime)) continue;

    if (candidate.roomId && ex.roomId && String(candidate.roomId) === String(ex.roomId)) {
      return `Room conflict (${ex.startTime}–${ex.endTime}) with another scheduled examination`;
    }

    const overlapFac = ex.facultyIds.find((f) => candFaculty.has(String(f)));
    if (overlapFac) {
      return `Invigilator clash (${ex.startTime}–${ex.endTime}): faculty ${String(overlapFac)} is already assigned`;
    }

    const overlapStuCount = ex.studentIds.filter((s) => candStudents.has(String(s))).length;
    if (overlapStuCount > 0) {
      return `Student clash (${ex.startTime}–${ex.endTime}): ${overlapStuCount} registered student(s) overlap with another scheduled exam`;
    }
  }

  return null;
}

async function acquireDayReservationSlot(
  collegeId: string,
  dateKey: string,
  entry: ITimetableReservationEntry,
  maxRetries = 5,
): Promise<void> {
  const collegeOid = new Types.ObjectId(collegeId);
  try {
    await ExamTimetableReservation.updateOne(
    { collegeId: collegeOid, dateKey },
    { $setOnInsert: { collegeId: collegeOid, dateKey, revision: 0, entries: [] } },
    { upsert: true },
  );
  } catch (error: any) {
    if (error?.code !== 11000) throw error;
  }

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const doc = await ExamTimetableReservation.findOne({ collegeId: collegeOid, dateKey }).lean();
    if (!doc) throw new AppError(500, 'Reservation record missing');

    const conflict = detectConflictsAgainstEntries(entry, doc.entries);
    if (conflict) {
      throw new AppError(409, conflict);
    }

    const filtered = doc.entries.filter((e) => String(e.examScheduleId) !== String(entry.examScheduleId));
    filtered.push(entry);

    const updated = await ExamTimetableReservation.findOneAndUpdate(
      { _id: doc._id, collegeId, revision: doc.revision },
      { $set: { entries: filtered }, $inc: { revision: 1 } },
      { new: true },
    );
    if (updated) return;
  }

  throw new AppError(409, 'Concurrent timetable publish conflict detected; retry now');
}

const REVISION_LOCK_TTL_MS = 30_000;

async function acquireScheduleRevisionLock(
  collegeId: string,
  scheduleId: string,
  expectedStatuses: string[],
  expectedRevision: number | undefined,
  claimToken: string,
): Promise<void> {
  const staleBefore = new Date(Date.now() - REVISION_LOCK_TTL_MS);
  const revClause =
    expectedRevision === undefined || expectedRevision === 1
      ? { $or: [{ revisionNumber: expectedRevision ?? 1 }, { revisionNumber: { $exists: false } }] }
      : { revisionNumber: expectedRevision };
  const locked = await ExamSchedule.findOneAndUpdate(
    {
      _id: scheduleId,
      collegeId,
      status: { $in: expectedStatuses },
      $and: [
        revClause,
        { $or: [{ revisionLock: { $exists: false } }, { 'revisionLock.at': { $lt: staleBefore } }] },
      ],
    },
    { $set: { revisionLock: { token: claimToken, at: new Date() } } },
    { new: true },
  );
  if (!locked) {
    throw new AppError(409, 'Schedule changed concurrently; retry operation');
  }
}

async function releaseScheduleRevisionLock(collegeId: string, scheduleId: string, claimToken: string): Promise<void> {
  await ExamSchedule.updateOne(
    { _id: scheduleId, collegeId, 'revisionLock.token': claimToken },
    { $unset: { revisionLock: 1 } },
  ).catch(() => undefined);
}

async function releaseDayReservationSlot(
  collegeId: string,
  dateKey: string,
  examScheduleId: Types.ObjectId,
  claimToken?: string,
  maxRetries = 5,
): Promise<void> {
  const collegeOid = new Types.ObjectId(collegeId);
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const doc = await ExamTimetableReservation.findOne({ collegeId: collegeOid, dateKey }).lean();
    if (!doc) return;
    const filtered = doc.entries.filter((e) => {
      if (String(e.examScheduleId) !== String(examScheduleId)) return true;
      if (claimToken !== undefined) return e.claimToken !== claimToken;
      return false;
    });
    if (filtered.length === doc.entries.length) return;
    const updated = await ExamTimetableReservation.findOneAndUpdate(
      { _id: doc._id, collegeId, revision: doc.revision },
      { $set: { entries: filtered }, $inc: { revision: 1 } },
      { new: true },
    );
    if (updated) return;
  }
  throw new AppError(409, 'Concurrent timetable update prevented releasing slot; retry');
}

export async function createTimetableDraft(
  collegeId: string,
  input: {
    examSessionId: string;
    semesterId: string;
    courseId: string;
    date: string;
    startTime: string;
    endTime: string;
    roomId?: string;
    venue?: string;
    invigilatorIds?: string[];
    scheduleGroup?: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  await assertTimetableCourseScope(collegeId, input.courseId, scope);
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const dateObj = new Date(input.date);
  assertWithinSessionDates(pinned.session, dateObj);

  await Promise.all([
    assertCollegeRef(Semester, collegeId, input.semesterId, 'semesterId'),
    assertCollegeRef(Course, collegeId, input.courseId, 'courseId'),
    assertCollegeRef(ExamRoom, collegeId, input.roomId, 'roomId'),
    assertCollegeRefs(Faculty, collegeId, input.invigilatorIds, 'invigilatorIds'),
  ]);
  if (pinned.session.semesterIds?.length && !pinned.session.semesterIds.some((id) => String(id) === input.semesterId)) {
    throw new AppError(400, 'Semester does not belong to the examination session');
  }

  const dateKey = toDateKey(dateObj);
  const studentIds = await resolveSessionCourseStudents(collegeId, pinned.session._id, new Types.ObjectId(input.courseId) as any);
  const candEntry: ITimetableReservationEntry = {
    examScheduleId: new Types.ObjectId(),
    examSessionId: pinned.session._id as unknown as Types.ObjectId,
    courseId: new Types.ObjectId(input.courseId),
    roomId: input.roomId ? new Types.ObjectId(input.roomId) : undefined,
    facultyIds: (input.invigilatorIds ?? []).map((id) => new Types.ObjectId(id)),
    studentIds,
    startTime: input.startTime,
    endTime: input.endTime,
    scheduleGroup: input.scheduleGroup,
    status: 'reserved',
  };

  const dayStart = new Date(`${dateKey}T00:00:00.000Z`);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const [reservation, sameDaySchedules] = await Promise.all([
    ExamTimetableReservation.findOne({ collegeId, dateKey }).lean(),
    ExamSchedule.find({
      collegeId,
      date: { $gte: dayStart, $lt: dayEnd },
      status: { $ne: 'cancelled' },
    })
      .select('_id examSessionId courseId roomId invigilatorIds startTime endTime scheduleGroup status')
      .lean(),
  ]);

  if (reservation?.entries?.length) {
    const conflict = detectConflictsAgainstEntries(candEntry, reservation.entries);
    if (conflict) throw new AppError(409, conflict);
  }
  if (sameDaySchedules.length > 0) {
    const draftEntries: ITimetableReservationEntry[] = [];
    for (const s of sameDaySchedules) {
      const sStudents = s.examSessionId && s.courseId
        ? await resolveSessionCourseStudents(collegeId, s.examSessionId as any, s.courseId as any)
        : [];
      draftEntries.push({
        examScheduleId: s._id as Types.ObjectId,
        examSessionId: (s.examSessionId ?? pinned.session._id) as unknown as Types.ObjectId,
        courseId: s.courseId as unknown as Types.ObjectId,
        roomId: s.roomId as unknown as Types.ObjectId | undefined,
        facultyIds: (s.invigilatorIds ?? []) as unknown as Types.ObjectId[],
        studentIds: sStudents,
        startTime: s.startTime,
        endTime: s.endTime,
        scheduleGroup: s.scheduleGroup,
        status: s.status === 'scheduled' ? 'published' : 'reserved',
      });
    }
    const conflict = detectConflictsAgainstEntries(candEntry, draftEntries);
    if (conflict) throw new AppError(409, conflict);
  }

  let venue = input.venue;
  if (!venue && input.roomId) {
    const room = await ExamRoom.findOne({ _id: input.roomId, collegeId }).select('code name').lean();
    if (room) venue = `${room.code} — ${room.name}`;
  }

  const mappedExamType = ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'].includes(
    pinned.session.examType,
  )
    ? pinned.session.examType
    : 'regular';

  const doc = await ExamSchedule.create({
    collegeId,
    examSessionId: pinned.session._id,
    semesterId: input.semesterId,
    courseId: input.courseId,
    examType: mappedExamType,
    date: dateObj,
    startTime: input.startTime,
    endTime: input.endTime,
    venue,
    roomId: input.roomId,
    invigilatorIds: input.invigilatorIds ?? [],
    scheduleGroup: input.scheduleGroup,
    status: 'draft',
    revisionNumber: 1,
    revisionHistory: [
      {
        revision: 1,
        action: 'draft_created',
        date: dateObj,
        startTime: input.startTime,
        endTime: input.endTime,
        venue,
        roomId: input.roomId as any,
        actorId: actor.userId as any,
        actorName: actor.userName,
        at: new Date(),
      },
    ],
  });

  await createAuditLog({
    collegeId,
    entityType: 'ExamSchedule',
    entityId: String(doc._id),
    entityName: `${pinned.session.code} Draft Schedule`,
    action: 'create',
    changes: [],
    performedBy: actor.userName,
  });

  return doc;
}

export async function autoGenerateTimetableDrafts(
  collegeId: string,
  input: {
    examSessionId: string;
    startDate?: string;
    slots: Array<{ startTime: string; endTime: string }>;
    skipWeekends: boolean;
    courseIds?: string[];
    roomIds?: string[];
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Students cannot generate timetables');
  const scopedCourses = scope?.departmentOnly ? await Course.find({ collegeId, departmentId: scope.departmentId ?? null }).select('_id').lean() : null;
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const start = new Date(input.startDate ?? pinned.session.examStartDate);
  const end = new Date(pinned.session.examEndDate);
  if (start > end) throw new AppError(400, 'Start date cannot exceed session end date');

  // Gather candidate courses from non-rejected registrations in this session
  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId: pinned.session._id,
    status: { $nin: ['rejected', 'cancelled'] },
    ...(input.courseIds?.length ? { courseId: { $in: input.courseIds.map((c) => new Types.ObjectId(c)) } } : {}),
  })
    .select('studentId courseId semesterId')
    .lean();

  const existingScheds = await ExamSchedule.find({
    collegeId,
    examSessionId: pinned.session._id,
    status: { $ne: 'cancelled' },
  }).lean();
  const alreadyScheduledCourses = new Set(existingScheds.map((s) => String(s.courseId)));

  const allowedCourses = scopedCourses ? new Set(scopedCourses.map(c => String(c._id))) : null;
  const courseStudents = new Map<string, { courseId: string; semesterId: string; students: Set<string> }>();
  for (const r of regs) {
    if (!r.courseId || (allowedCourses && !allowedCourses.has(String(r.courseId)))) continue;
    const cid = String(r.courseId);
    if (alreadyScheduledCourses.has(cid)) continue;
    if (!courseStudents.has(cid)) {
      courseStudents.set(cid, { courseId: cid, semesterId: String(r.semesterId), students: new Set() });
    }
    courseStudents.get(cid)!.students.add(String(r.studentId));
  }

  const rooms = await ExamRoom.find({
    collegeId,
    status: 'active',
    ...(input.roomIds?.length ? { _id: { $in: input.roomIds.map((id) => new Types.ObjectId(id)) } } : {}),
  })
    .sort({ capacity: -1 })
    .lean();

  const candidateDays: Date[] = [];
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDay();
    if (input.skipWeekends && (day === 0 || day === 6)) continue;
    candidateDays.push(new Date(d));
  }

  // Track placed student IDs & rooms in-memory for the generated batch (final CAS checked on publish)
  const slotStudentMap = new Map<string, Set<string>>();
  const slotRoomMap = new Map<string, Set<string>>();

  const occupiedSchedules = await ExamSchedule.find({ collegeId, status: { $ne: 'cancelled' }, date: { $gte: start, $lte: end } }).lean();
  for (const s of occupiedSchedules) {
    const slotKey = `${toDateKey(s.date)}|${s.startTime}-${s.endTime}`;
    if (s.examSessionId) {
      const students = await resolveSessionCourseStudents(collegeId, s.examSessionId as any, s.courseId as any);
      if (!slotStudentMap.has(slotKey)) slotStudentMap.set(slotKey, new Set());
      students.forEach(id => slotStudentMap.get(slotKey)!.add(String(id)));
    }
    if (s.roomId) {
      if (!slotRoomMap.has(slotKey)) slotRoomMap.set(slotKey, new Set());
      slotRoomMap.get(slotKey)!.add(String(s.roomId));
    }
  }

  const createdDrafts: any[] = [];
  const unmetConstraints: Array<{ courseId: string; reason: string }> = [];

  for (const item of courseStudents.values()) {
    let placed = false;
    for (const day of candidateDays) {
      const dateKey = toDateKey(day);
      for (const slot of input.slots) {
        const slotKey = `${dateKey}|${slot.startTime}-${slot.endTime}`;
        const overlaps = (key: string) => {
          const [dayKey, times] = key.split('|');
          const [from, to] = (times ?? '').split('-');
          return dayKey === dateKey && !!from && !!to && timesOverlap(slot.startTime, slot.endTime, from, to);
        };
        const occupiedStudents = new Set([...slotStudentMap].filter(([key]) => overlaps(key)).flatMap(([, ids]) => [...ids]));
        let hasClash = false;
        for (const sid of item.students) {
          if (occupiedStudents.has(sid)) {
            hasClash = true;
            break;
          }
        }
        if (hasClash) continue;

        const usedRooms = new Set([...slotRoomMap].filter(([key]) => overlaps(key)).flatMap(([, ids]) => [...ids]));
        const availableRoom = rooms.find((rm) => !usedRooms.has(String(rm._id)) && rm.capacity >= item.students.size) ?? rooms.find((rm) => !usedRooms.has(String(rm._id)));
        if (rooms.length > 0 && !availableRoom) continue;

        let draft: any;
        try {
          draft = await createTimetableDraft(
            collegeId,
            {
              examSessionId: String(pinned.session._id),
              semesterId: item.semesterId,
              courseId: item.courseId,
              date: dateKey,
              startTime: slot.startTime,
              endTime: slot.endTime,
              roomId: availableRoom ? String(availableRoom._id) : undefined,
              venue: availableRoom ? `${availableRoom.code} — ${availableRoom.name}` : undefined,
            },
            actor,
            scope,
          );
        } catch (err: any) {
          if (err instanceof AppError && err.statusCode === 409) {
            continue;
          }
          throw err;
        }

        if (!slotStudentMap.has(slotKey)) slotStudentMap.set(slotKey, new Set());
        item.students.forEach((s) => slotStudentMap.get(slotKey)!.add(s));
        if (availableRoom) {
          if (!slotRoomMap.has(slotKey)) slotRoomMap.set(slotKey, new Set());
          slotRoomMap.get(slotKey)!.add(String(availableRoom._id));
        }

        createdDrafts.push(draft);
        placed = true;
        break;
      }
      if (placed) break;
    }

    if (!placed) {
      unmetConstraints.push({
        courseId: item.courseId,
        reason: 'Insufficient clash-free days, rooms, or timeslots within session exam window',
      });
    }
  }

  return {
    examSessionId: String(pinned.session._id),
    createdCount: createdDrafts.length,
    unmetCount: unmetConstraints.length,
    drafts: createdDrafts,
    unmetConstraints,
  };
}

export async function approveTimetableSchedule(
  collegeId: string,
  scheduleId: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(scheduleId)) throw new AppError(400, 'Invalid schedule identifier');
  const sched = await ExamSchedule.findOne({ _id: scheduleId, collegeId });
  if (!sched) throw new AppError(404, 'Examination schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (sched.status !== 'draft') {
    throw new AppError(409, `Only draft schedules can be approved (current: ${sched.status})`);
  }

  const updated = await ExamSchedule.findOneAndUpdate(
    { _id: scheduleId, collegeId, status: 'draft' },
    {
      $set: {
        status: 'approved',
        approvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        approvedAt: new Date(),
      },
      $push: {
        revisionHistory: {
          revision: sched.revisionNumber,
          action: 'approved',
          date: sched.date,
          startTime: sched.startTime,
          endTime: sched.endTime,
          venue: sched.venue,
          roomId: sched.roomId,
          actorId: actor.userId as any,
          actorName: actor.userName,
          at: new Date(),
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Schedule changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'ExamSchedule',
    entityId: scheduleId,
    entityName: `Schedule-${scheduleId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: 'draft', newValue: 'approved' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function publishTimetableSchedule(
  collegeId: string,
  scheduleId: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(scheduleId)) throw new AppError(400, 'Invalid schedule identifier');
  const sched = await ExamSchedule.findOne({ _id: scheduleId, collegeId });
  if (!sched) throw new AppError(404, 'Examination schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!sched.examSessionId) {
    throw new AppError(409, 'Schedule must be linked to an ExamSession before publishing');
  }
  if (!['draft', 'approved'].includes(sched.status)) {
    throw new AppError(409, `Schedule in status "${sched.status}" cannot be published`);
  }

  await loadPinnedSessionPolicy(collegeId, String(sched.examSessionId));
  const studentIds = await resolveSessionCourseStudents(collegeId, sched.examSessionId as any, sched.courseId as any);
  const dateKey = toDateKey(sched.date);

  const curRevision = sched.revisionNumber ?? 1;
  const claimToken = new Types.ObjectId().toString();
  await acquireScheduleRevisionLock(collegeId, scheduleId, ['draft', 'approved'], sched.revisionNumber, claimToken);

  const entry: ITimetableReservationEntry = {
    examScheduleId: sched._id as Types.ObjectId,
    examSessionId: sched.examSessionId as unknown as Types.ObjectId,
    courseId: sched.courseId as unknown as Types.ObjectId,
    roomId: sched.roomId as unknown as Types.ObjectId | undefined,
    facultyIds: (sched.invigilatorIds ?? []) as unknown as Types.ObjectId[],
    studentIds,
    startTime: sched.startTime,
    endTime: sched.endTime,
    scheduleGroup: sched.scheduleGroup,
    status: 'published',
    claimToken,
  };

  let published: typeof sched | null = null;
  let acquired = false;
  try {
    // Acquire durable CAS day reservation under revisionLock BEFORE flipping status -> scheduled
    await acquireDayReservationSlot(collegeId, dateKey, entry);
    acquired = true;

    published = await ExamSchedule.findOneAndUpdate(
      {
        _id: scheduleId,
        collegeId,
        status: { $in: ['draft', 'approved'] },
        'revisionLock.token': claimToken,
        ...(sched.revisionNumber !== undefined ? { revisionNumber: curRevision } : {}),
      },
      {
        $set: {
          status: 'scheduled',
          revisionNumber: curRevision,
          publishedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          publishedAt: new Date(),
        },
        $unset: { revisionLock: 1 },
        $push: {
          revisionHistory: {
            revision: curRevision,
            action: 'published',
            date: sched.date,
            startTime: sched.startTime,
            endTime: sched.endTime,
            venue: sched.venue,
            roomId: sched.roomId,
            actorId: actor.userId as any,
            actorName: actor.userName,
            at: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!published) {
      await releaseDayReservationSlot(collegeId, dateKey, sched._id as Types.ObjectId, claimToken).catch(() => undefined);
      throw new AppError(409, 'Schedule state changed concurrently');
    }
  } catch (err) {
    if (acquired) {
      await releaseDayReservationSlot(collegeId, dateKey, sched._id as Types.ObjectId, claimToken).catch(() => undefined);
    }
    await releaseScheduleRevisionLock(collegeId, scheduleId, claimToken);
    throw err;
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSchedule',
    entityId: scheduleId,
    entityName: `Schedule-${scheduleId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: sched.status, newValue: 'scheduled' }],
    performedBy: actor.userName,
  });

  return published;
}

export async function revisePublishedTimetable(
  collegeId: string,
  scheduleId: string,
  input: {
    date?: string;
    startTime?: string;
    endTime?: string;
    roomId?: string;
    venue?: string;
    invigilatorIds?: string[];
    scheduleGroup?: string;
    reason: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(scheduleId)) throw new AppError(400, 'Invalid schedule identifier');
  const sched = await ExamSchedule.findOne({ _id: scheduleId, collegeId });
  if (!sched) throw new AppError(404, 'Examination schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (!sched.examSessionId) throw new AppError(409, 'Schedule requires an ExamSession');
  if (!['scheduled', 'draft', 'approved'].includes(sched.status)) {
    throw new AppError(409, `Schedule in status "${sched.status}" cannot be revised`);
  }

  const pinned = await loadPinnedSessionPolicy(collegeId, String(sched.examSessionId));
  const nextDate = input.date ? new Date(input.date) : sched.date;
  const nextStart = input.startTime ?? sched.startTime;
  const nextEnd = input.endTime ?? sched.endTime;
  if (nextEnd <= nextStart) throw new AppError(400, 'endTime must be strictly after startTime');
  assertWithinSessionDates(pinned.session, nextDate);

  const nextRoomId = input.roomId !== undefined ? input.roomId : sched.roomId ? String(sched.roomId) : undefined;
  const nextInvigs = input.invigilatorIds ?? (sched.invigilatorIds ?? []).map(String);
  await Promise.all([
    assertCollegeRef(ExamRoom, collegeId, nextRoomId, 'roomId'),
    assertCollegeRefs(Faculty, collegeId, nextInvigs, 'invigilatorIds'),
  ]);

  let nextVenue = input.venue ?? sched.venue;
  if (input.roomId && !input.venue) {
    const rm = await ExamRoom.findOne({ _id: input.roomId, collegeId }).select('code name').lean();
    if (rm) nextVenue = `${rm.code} — ${rm.name}`;
  }

  const oldDateKey = toDateKey(sched.date);
  const newDateKey = toDateKey(nextDate);

  const curRevision = sched.revisionNumber ?? 1;
  const nextRevision = curRevision + 1;
  const claimToken = new Types.ObjectId().toString();
  await acquireScheduleRevisionLock(collegeId, scheduleId, [sched.status], sched.revisionNumber, claimToken);

  let updated: typeof sched | null = null;
  let acquiredNew = false;
  try {
    if (sched.status === 'scheduled') {
      const studentIds = await resolveSessionCourseStudents(collegeId, sched.examSessionId as any, sched.courseId as any);
      const pendingEntry: ITimetableReservationEntry = {
        examScheduleId: sched._id as Types.ObjectId,
        examSessionId: sched.examSessionId as unknown as Types.ObjectId,
        courseId: sched.courseId as unknown as Types.ObjectId,
        roomId: nextRoomId ? new Types.ObjectId(nextRoomId) : undefined,
        facultyIds: nextInvigs.map((id) => new Types.ObjectId(id)),
        studentIds,
        startTime: nextStart,
        endTime: nextEnd,
        scheduleGroup: input.scheduleGroup ?? sched.scheduleGroup,
        status: 'published',
        claimToken,
      };
      await acquireDayReservationSlot(collegeId, newDateKey, pendingEntry);
      acquiredNew = true;

      if (oldDateKey !== newDateKey) {
        try {
          await releaseDayReservationSlot(collegeId, oldDateKey, sched._id as Types.ObjectId);
        } catch (relErr) {
          await releaseDayReservationSlot(collegeId, newDateKey, sched._id as Types.ObjectId, claimToken).catch(() => undefined);
          acquiredNew = false;
          throw relErr;
        }
      }
    }

    updated = await ExamSchedule.findOneAndUpdate(
      {
        _id: scheduleId,
        collegeId,
        status: sched.status,
        'revisionLock.token': claimToken,
        ...(sched.revisionNumber !== undefined ? { revisionNumber: curRevision } : {}),
      },
      {
        $set: {
          date: nextDate,
          startTime: nextStart,
          endTime: nextEnd,
          roomId: nextRoomId || undefined,
          venue: nextVenue,
          invigilatorIds: nextInvigs,
          scheduleGroup: input.scheduleGroup ?? sched.scheduleGroup,
          revisionNumber: nextRevision,
        },
        $unset: { revisionLock: 1 },
        $push: {
          revisionHistory: {
            revision: nextRevision,
            action: 'revised',
            date: nextDate,
            startTime: nextStart,
            endTime: nextEnd,
            venue: nextVenue,
            roomId: nextRoomId as any,
            reason: input.reason,
            actorId: actor.userId as any,
            actorName: actor.userName,
            at: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!updated) {
      if (acquiredNew) {
        await releaseDayReservationSlot(collegeId, newDateKey, sched._id as Types.ObjectId, claimToken).catch(() => undefined);
      }
      throw new AppError(409, 'Schedule changed concurrently; retry revision');
    }
  } catch (err) {
    if (acquiredNew && oldDateKey !== newDateKey) {
      await releaseDayReservationSlot(collegeId, newDateKey, sched._id as Types.ObjectId, claimToken).catch(() => undefined);
    }
    await releaseScheduleRevisionLock(collegeId, scheduleId, claimToken);
    throw err;
  }

  if ((input as any).notifyStudents) {
    const course = await Course.findById(sched.courseId).select('code name').lean();
    await ExamNotification.create({
      collegeId,
      examSessionId: sched.examSessionId,
      title: `Timetable Revision: ${course?.code ?? 'Exam'} (v${nextRevision})`,
      body: `Scheduled exam updated to ${toDateKey(nextDate)} ${nextStart}–${nextEnd}${nextVenue ? ` at ${nextVenue}` : ''}. Reason: ${input.reason}`,
      category: 'timetable_revision',
      priority: 'important',
      status: 'draft',
      targetCriteria: {
        programmeIds: (pinned.session.programmeIds ?? []) as any,
        departmentIds: (
          pinned.session.departmentIds?.length
            ? pinned.session.departmentIds
            : scope?.departmentOnly && scope.departmentId
              ? [scope.departmentId]
              : []
        ) as any,
        semesterIds: [sched.semesterId],
      },
      attachments: [],
      currentRevision: 1,
      createdBy: actor.userId as any,
      updatedBy: actor.userId as any,
      revisions: [
        {
          revision: 1,
          title: `Timetable Revision: ${course?.code ?? 'Exam'} (v${nextRevision})`,
          body: `Scheduled exam updated to ${toDateKey(nextDate)} ${nextStart}–${nextEnd}${nextVenue ? ` at ${nextVenue}` : ''}. Reason: ${input.reason}`,
          category: 'timetable_revision',
          status: 'draft',
          actorId: actor.userId as any,
          actorName: actor.userName,
          reason: input.reason,
          at: new Date(),
        },
      ],
    });
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSchedule',
    entityId: scheduleId,
    entityName: `Schedule-${scheduleId.slice(-6)}`,
    action: 'update',
    changes: [
      { field: 'revisionNumber', displayName: 'Revision', oldValue: sched.revisionNumber, newValue: nextRevision },
      { field: 'reason', displayName: 'Reason', oldValue: null, newValue: input.reason },
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function cancelTimetableSchedule(
  collegeId: string,
  scheduleId: string,
  reason: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
  notifyStudents = true,
) {
  if (!Types.ObjectId.isValid(scheduleId)) throw new AppError(400, 'Invalid schedule identifier');
  const sched = await ExamSchedule.findOne({ _id: scheduleId, collegeId });
  if (!sched) throw new AppError(404, 'Examination schedule not found');
  await assertTimetableCourseScope(collegeId, sched.courseId, scope);
  if (sched.status === 'conducted' || sched.status === 'cancelled') {
    throw new AppError(409, `Schedule is already ${sched.status}`);
  }

  const currentRevision = sched.revisionNumber ?? 1;
  const nextRevision = currentRevision + 1;
  const claimToken = new Types.ObjectId().toString();
  await acquireScheduleRevisionLock(collegeId, scheduleId, [sched.status], sched.revisionNumber, claimToken);

  let updated: typeof sched | null = null;
  try {
    if (sched.status === 'scheduled') {
      await releaseDayReservationSlot(collegeId, toDateKey(sched.date), sched._id as Types.ObjectId);
    }
    updated = await ExamSchedule.findOneAndUpdate(
      {
        _id: scheduleId,
        collegeId,
        status: sched.status,
        'revisionLock.token': claimToken,
        ...(sched.revisionNumber !== undefined ? { revisionNumber: sched.revisionNumber } : {}),
      },
      {
        $set: {
          status: 'cancelled',
          cancelledBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          cancelledAt: new Date(),
          cancellationReason: reason,
          revisionNumber: nextRevision,
        },
        $unset: { revisionLock: 1 },
        $push: {
          revisionHistory: {
            revision: nextRevision,
            action: 'cancelled',
            reason,
            actorId: actor.userId as any,
            actorName: actor.userName,
            at: new Date(),
          },
        },
      },
      { new: true },
    );
    if (!updated) {
      throw new AppError(409, 'Schedule changed concurrently; retry cancellation');
    }
  } catch (err) {
    await releaseScheduleRevisionLock(collegeId, scheduleId, claimToken);
    throw err;
  }

  if (sched.status === 'scheduled') {
    if (notifyStudents && sched.examSessionId) {
      const pinned = await loadPinnedSessionPolicy(collegeId, String(sched.examSessionId)).catch(() => null);
      const course = await Course.findOne({ _id: sched.courseId, collegeId }).select('code name').lean();
      if (pinned) {
        await ExamNotification.create({
          collegeId,
          examSessionId: sched.examSessionId,
          title: `Exam Cancelled: ${course?.code ?? 'Exam'} (v${nextRevision})`,
          body: `Scheduled exam on ${toDateKey(sched.date)} (${sched.startTime}–${sched.endTime}) has been cancelled. Reason: ${reason}`,
          category: 'timetable_revision',
          priority: 'important',
          status: 'draft',
          targetCriteria: {
            programmeIds: (pinned.session.programmeIds ?? []) as any,
            departmentIds: (
              pinned.session.departmentIds?.length
                ? pinned.session.departmentIds
                : scope?.departmentOnly && scope.departmentId
                  ? [scope.departmentId]
                  : []
            ) as any,
            semesterIds: [sched.semesterId],
          },
          attachments: [],
          currentRevision: 1,
          createdBy: actor.userId as any,
          updatedBy: actor.userId as any,
          revisions: [
            {
              revision: 1,
              title: `Exam Cancelled: ${course?.code ?? 'Exam'} (v${nextRevision})`,
              body: `Scheduled exam on ${toDateKey(sched.date)} (${sched.startTime}–${sched.endTime}) has been cancelled. Reason: ${reason}`,
              category: 'timetable_revision',
              status: 'draft',
              actorId: actor.userId as any,
              actorName: actor.userName,
              reason,
              at: new Date(),
            },
          ],
        });
      }
    }
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamSchedule',
    entityId: scheduleId,
    entityName: `Schedule-${scheduleId.slice(-6)}`,
    action: 'update',
    changes: [{ field: 'status', displayName: 'Status', oldValue: sched.status, newValue: 'cancelled' }],
    performedBy: actor.userName,
  });

  return updated;
}

export async function listSessionTimetables(
  collegeId: string,
  params: { examSessionId?: string; status?: string },
  scope?: AuthScope,
) {
  const filter: Record<string, unknown> = { collegeId };
  scopeNotApplicable(filter);

  if (params.examSessionId && Types.ObjectId.isValid(params.examSessionId)) {
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }

  if (scope?.departmentOnly) {
    const courses = scope.departmentId ? await Course.find({ collegeId, departmentId: scope.departmentId }).select('_id').lean() : [];
    filter.courseId = { $in: courses.map(c => c._id) };
  }
  if (scope?.selfOnly && !scope.studentId) return { items: [] };
  if (scope?.selfOnly && scope.studentId) {
    filter.status = 'scheduled';
    const myRegs = await ExamRegistration.find({
      collegeId,
      studentId: scope.studentId,
      status: { $nin: ['rejected', 'cancelled'] },
      ...(filter.examSessionId ? { examSessionId: filter.examSessionId } : {}),
    })
      .select('courseId examSessionId')
      .lean();
    if (myRegs.length === 0) return { items: [] };
    filter.$or = myRegs
      .filter((r) => r.courseId)
      .map((r) => ({
        courseId: r.courseId,
        ...(r.examSessionId ? { examSessionId: r.examSessionId } : {}),
      }));
  } else if (params.status) {
    filter.status = params.status;
  }

  const items = await ExamSchedule.find(filter)
    .sort({ date: 1, startTime: 1 })
    .populate('courseId', 'code name credits type')
    .populate('semesterId', 'number year')
    .populate('roomId', 'code name building capacity')
    .populate('examSessionId', 'code name examType status')
    .lean();

  return { items };
}

export async function exportSessionTimetablePdf(
  collegeId: string,
  examSessionId: string,
  scope?: AuthScope,
): Promise<{ buffer: Buffer; filename: string }> {
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const college = await College.findById(collegeId).select('name code').lean();
  const { items } = await listSessionTimetables(collegeId, { examSessionId }, scope);

  const pdf = new PdfRenderer()
    .header({
      title: `${college?.name ?? 'Institution'} — Examination Timetable`,
      subtitle: `${pinned.session.code} · ${pinned.session.name} (${pinned.session.examType.toUpperCase()})`,
    })
    .keyValueBlock([
      { label: 'Session Code', value: pinned.session.code },
      { label: 'Exam Window', value: `${toDateKey(pinned.session.examStartDate)} to ${toDateKey(pinned.session.examEndDate)}` },
      { label: 'Policy Version', value: `${pinned.policy.code} v${pinned.version.version}` },
      { label: 'Total Scheduled', value: String(items.length) },
    ])
    .table({
      title: 'Scheduled Examination Papers',
      headers: ['Date', 'Time', 'Course', 'Venue / Room', 'Status', 'Rev'],
      columnWidths: [68, 74, 145, 106, 70, 32],
      columnAligns: ['left', 'left', 'left', 'left', 'center', 'center'],
      fontSize: 9,
      rows: items.map((s: any) => [
        toDateKey(s.date),
        `${s.startTime}–${s.endTime}`,
        s.courseId ? `${s.courseId.code} — ${s.courseId.name}` : '—',
        s.venue || (s.roomId ? (s.roomId.name ? `${s.roomId.code} — ${s.roomId.name}` : `${s.roomId.code}`) : '—'),
        String(s.status).toUpperCase(),
        `v${s.revisionNumber ?? 1}`,
      ]),
    })
    .footer({ left: `Generated ${new Date().toISOString().slice(0, 10)}`, right: 'Juvion ERP Examination Branch' });

  const buffer = await pdf.build();
  return { buffer, filename: `timetable-${pinned.session.code}.pdf` };
}

export async function exportSessionTimetableCsv(
  collegeId: string,
  examSessionId: string,
  scope?: AuthScope,
): Promise<{ csv: string; filename: string }> {
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const { items } = await listSessionTimetables(collegeId, { examSessionId }, scope);

  const escapeCsv = (v: unknown) => {
    const raw = String(v ?? '');
    const s = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Date', 'StartTime', 'EndTime', 'CourseCode', 'CourseName', 'Venue', 'Status', 'Revision'].join(',');
  const lines = items.map((s: any) =>
    [
      toDateKey(s.date),
      s.startTime,
      s.endTime,
      s.courseId?.code ?? '',
      s.courseId?.name ?? '',
      s.venue ?? '',
      s.status,
      s.revisionNumber ?? 1,
    ]
      .map(escapeCsv)
      .join(','),
  );
  return { csv: [header, ...lines].join('\r\n'), filename: `timetable-${pinned.session.code}.csv` };
}

