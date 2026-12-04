import crypto from 'crypto';
import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import { paginate } from '../../shared/pagination';
import { scopeNotApplicable, scopeViaStudents } from '../../shared/rbac/apply-scope';
import type { AuthScope } from '../../shared/rbac/types';
import { PdfRenderer } from '../../shared/pdf/PdfRenderer';
import { drawQrToPdf } from '../../shared/pdf/qr-matrix';
import { HallTicket, HallTicketCounter, type IHallTicket } from '../../models/academic-ops/HallTicket';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { SeatingPlan } from '../../models/academic-ops/SeatingPlan';
import { ExamAccommodation } from '../../models/academic-ops/ExamAccommodation';
import { Student } from '../../models/people/Student';
import { College } from '../../models/College';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { evaluateAndPersistRegistrationEligibility } from './exam-eligibility-service';
import { evaluateStudentSessionFeeEvidence } from './exam-payment-evidence';
import { assertStudentVisible, isSelfScoped } from './result-visibility';

function getSigningSecret(): string {
  return process.env.HALL_TICKET_SIGNING_SECRET || process.env.JWT_SECRET || 'juvion-dev-hall-ticket-secret';
}

export function deriveVerificationToken(collegeId: string, ticketId: string, issuedAt: Date, hallTicketNumber: string): string {
  const mac = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`ht:${collegeId}:${ticketId}:${issuedAt.getTime()}:${hallTicketNumber}`)
    .digest('base64url');
  return mac.slice(0, 32);
}

export function hashVerificationToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

async function nextHallTicketNumber(collegeId: string, sessionCode: string): Promise<string> {
  const clean = sessionCode.replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase() || 'EXAM';
  const counter = await HallTicketCounter.findOneAndUpdate(
    { collegeId: new Types.ObjectId(collegeId), key: clean },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  );
  return `HT-${clean}-${String(counter.seq).padStart(5, '0')}`;
}

async function buildHallTicketCourseSnapshot(collegeId: string, examSessionId: Types.ObjectId, studentId: Types.ObjectId, regs: any[]) {
  const courseIds = Array.from(new Set(regs.map((r) => r.courseId).filter(Boolean)));
  const [schedules, plans] = await Promise.all([
    ExamSchedule.find({
      collegeId,
      examSessionId,
      courseId: { $in: courseIds },
      status: { $in: ['approved', 'scheduled', 'conducted'] },
    })
      .populate('courseId', 'code name')
      .sort({ date: 1, startTime: 1 })
      .lean(),
    SeatingPlan.find({
      collegeId,
      examSessionId,
      'assignments.studentId': studentId,
    }).lean(),
  ]);

  const seatBySchedule = new Map<string, { roomName: string; seatNumber: string }>();
  for (const p of plans) {
    const match = (p.assignments ?? []).find((a) => String(a.studentId) === String(studentId));
    if (match) {
      seatBySchedule.set(String(p.examScheduleId), { roomName: p.roomName, seatNumber: match.seatNumber });
    }
  }

  return regs.map((r) => {
    const cid = r.courseId?._id ?? r.courseId;
    const sched: any = schedules.find((s) => String((s.courseId as any)?._id ?? s.courseId) === String(cid));
    const seat = sched ? seatBySchedule.get(String(sched._id)) : undefined;
    return {
      courseId: cid,
      examScheduleId: sched?._id,
      courseCode: sched?.courseId?.code ?? r.courseId?.code,
      courseName: sched?.courseId?.name ?? r.courseId?.name,
      examDate: sched?.date,
      startTime: sched?.startTime,
      endTime: sched?.endTime,
      venue: seat?.roomName ?? sched?.venue,
      roomName: seat?.roomName,
      seatNumber: seat?.seatNumber,
    };
  });
}

async function buildStudentSnapshot(collegeId: string, studentId: Types.ObjectId) {
  const stu: any = await Student.findOne({ _id: studentId, collegeId })
    .populate('personId', 'firstName lastName name')
    .populate('programmeId', 'name code')
    .populate('branchId', 'name code departmentId')
    .lean();
  const fullName =
    stu?.personId?.name ||
    [stu?.personId?.firstName, stu?.personId?.lastName].filter(Boolean).join(' ') ||
    stu?.rollNumber ||
    'Student';
  return {
    student: stu,
    snapshot: {
      name: fullName,
      rollNumber: stu?.rollNumber,
      registrationNumber: stu?.registrationNumber,
      programmeName: stu?.programmeId?.name ?? stu?.programmeId?.code,
      departmentName: stu?.branchId?.name ?? stu?.branchId?.code,
    },
  };
}

export async function listSessionHallTickets(
  collegeId: string,
  params: { examSessionId?: string; status?: string; studentId?: string; page?: number; limit?: number },
  scope?: AuthScope,
) {
  if (isSelfScoped(scope) && !scope?.studentId) return { items: [], total: 0, page: 1, limit: 20, totalPages: 1 };
  const filter: Record<string, unknown> = { collegeId };
  if (params.examSessionId && Types.ObjectId.isValid(params.examSessionId)) {
    filter.examSessionId = new Types.ObjectId(params.examSessionId);
  }
  if (params.status) filter.status = params.status;
  if (isSelfScoped(scope)) {
    filter.studentId = new Types.ObjectId(scope!.studentId!);
    filter.status = 'issued';
  } else {
    await scopeViaStudents(filter, scope, collegeId, Student);
    if (params.studentId && Types.ObjectId.isValid(params.studentId)) {
      filter.$and = [...((filter.$and as any[]) ?? []), { studentId: new Types.ObjectId(params.studentId) }];
    }
  }
  scopeNotApplicable(filter);

  return paginate(HallTicket, filter, params.page ?? 1, params.limit ?? 20, { createdAt: -1 }, [
    { path: 'studentId', select: 'rollNumber registrationNumber personId', populate: { path: 'personId', select: 'name firstName lastName' } },
    { path: 'examSessionId', select: 'code name examType' },
    { path: 'semesterId', select: 'number name' },
    { path: 'courses.courseId', select: 'code name' },
  ] as any);
}

export async function previewHallTicketCandidates(collegeId: string, examSessionId: string, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const regFilter: Record<string, unknown> = {
    collegeId,
    examSessionId: pinned.session._id,
    status: { $nin: ['rejected', 'cancelled'] },
  };
  await scopeViaStudents(regFilter, scope, collegeId, Student);
  scopeNotApplicable(regFilter);

  const regs = await ExamRegistration.find(regFilter)
    .populate('studentId', 'rollNumber registrationNumber')
    .populate('courseId', 'code name')
    .lean();

  const byStudent = new Map<string, any[]>();
  for (const r of regs) {
    const sid = String((r.studentId as any)?._id ?? r.studentId);
    const list = byStudent.get(sid) ?? [];
    list.push(r);
    byStudent.set(sid, list);
  }

  const existingTickets = await HallTicket.find({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: { $in: Array.from(byStudent.keys()) },
  })
    .select('studentId status hallTicketNumber')
    .lean();
  const ticketByStu = new Map(existingTickets.map((t) => [String(t.studentId), t]));

  const ready: any[] = [];
  const blocked: any[] = [];

  for (const [stuId, stuRegs] of byStudent.entries()) {
    const approvedEligible = stuRegs.filter((r) => r.status === 'approved' && r.isEligible);
    const feeEv = await evaluateStudentSessionFeeEvidence(collegeId, stuId, String(pinned.session._id), {
      zeroChargeAuthorized: stuRegs.some((r) => r.zeroChargeAuthorized),
      feeWaiverApproved: stuRegs.some((r) => r.feeWaiver?.approved),
    });
    const existing = ticketByStu.get(stuId);
    const stuObj: any = stuRegs[0]?.studentId;

    const feeCleared = feeEv.examFeeClearance === 'cleared';
    const requiresFee = pinned.version.feeClearanceRequired !== false;
    const reasons: string[] = [];
    if (approvedEligible.length === 0) reasons.push('No approved eligible course registrations');
    if (feeEv.hasActiveFinancialHold) reasons.push('Active exam financial hold');
    if (requiresFee && !feeCleared && !stuRegs.some((r) => r.zeroChargeAuthorized)) {
      reasons.push(`Exam fee status is ${feeEv.examFeeClearance}`);
    }

    if (reasons.length === 0) {
      ready.push({
        studentId: stuId,
        rollNumber: stuObj?.rollNumber ?? stuObj?.registrationNumber ?? stuId,
        courseCount: approvedEligible.length,
        existingStatus: existing?.status ?? null,
        hallTicketNumber: existing?.hallTicketNumber ?? null,
      });
    } else {
      blocked.push({
        studentId: stuId,
        rollNumber: stuObj?.rollNumber ?? stuObj?.registrationNumber ?? stuId,
        courseCount: stuRegs.length,
        reasons,
        existingStatus: existing?.status ?? null,
      });
    }
  }

  return {
    examSessionId: String(pinned.session._id),
    sessionCode: pinned.session.code,
    readyCount: ready.length,
    blockedCount: blocked.length,
    ready,
    blocked,
  };
}

export async function generateSessionHallTickets(
  collegeId: string,
  input: { examSessionId: string; studentIds?: string[]; issueImmediately?: boolean },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
  canApprove = false,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (input.issueImmediately && !canApprove) {
    throw new AppError(403, 'Direct issuance requires Examination Branch approval authority');
  }

  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (['draft', 'completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot generate hall tickets for a ${pinned.session.status} examination session`);
  }
  const regFilter: Record<string, unknown> = {
    collegeId,
    examSessionId: pinned.session._id,
    status: 'approved',
    isEligible: true,
  };
  await scopeViaStudents(regFilter, scope, collegeId, Student);
  if (input.studentIds?.length) {
    regFilter.$and = [...((regFilter.$and as any[]) ?? []), { studentId: { $in: input.studentIds.map((id) => new Types.ObjectId(id)) } }];
  }
  scopeNotApplicable(regFilter);

  const regs = await ExamRegistration.find(regFilter).lean();
  const byStudent = new Map<string, any[]>();
  for (const r of regs) {
    const sid = String(r.studentId);
    const list = byStudent.get(sid) ?? [];
    list.push(r);
    byStudent.set(sid, list);
  }

  let generatedCount = 0;
  let issuedCount = 0;
  let skippedCount = 0;
  const tickets: IHallTicket[] = [];
  const mappedExamType = ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'].includes(pinned.session.examType)
    ? pinned.session.examType
    : 'regular';

  for (const [stuId, stuRegs] of byStudent.entries()) {
    const existing = await HallTicket.findOne({ collegeId, studentId: stuId, examSessionId: pinned.session._id });
    if (existing && (existing.status === 'issued' || existing.status === 'revoked')) {
      skippedCount += 1;
      tickets.push(existing);
      continue;
    }

    // Re-check live eligibility and payment evidence on server before generating
    const eligibleRegs: any[] = [];
    for (const r of stuRegs) {
      const ev = await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
      if (ev.decision.isEligible) eligibleRegs.push(r);
    }
    if (eligibleRegs.length === 0) {
      skippedCount += 1;
      continue;
    }

    const stuOid = new Types.ObjectId(stuId);
    const [courseSnaps, stuSnap] = await Promise.all([
      buildHallTicketCourseSnapshot(collegeId, pinned.session._id, stuOid, eligibleRegs),
      buildStudentSnapshot(collegeId, stuOid),
    ]);
    const htNum = existing?.hallTicketNumber || (await nextHallTicketNumber(collegeId, pinned.session.code));
    const semId = eligibleRegs[0].semesterId ?? pinned.session.semesterIds[0];
    const now = new Date();

    let ticket: IHallTicket;
    if (existing) {
      const updatedDraft = await HallTicket.findOneAndUpdate(
        { _id: existing._id, collegeId, status: 'draft' },
        {
          $set: {
            courses: courseSnaps,
            studentSnapshot: stuSnap.snapshot,
            sessionSnapshot: {
              code: pinned.session.code,
              name: pinned.session.name,
              examType: pinned.session.examType,
              policyVersion: pinned.version.version,
            },
            eligibilityStatus: 'eligible',
            ...(input.issueImmediately
              ? {
                  status: 'issued',
                  issuedAt: now,
                  issuedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
                  verificationTokenHash: hashVerificationToken(
                    deriveVerificationToken(collegeId, String(existing._id), now, existing.hallTicketNumber),
                  ),
                }
              : {}),
          },
          ...(input.issueImmediately
            ? {
                $push: {
                  history: {
                    action: 'issued',
                    hallTicketNumber: existing.hallTicketNumber,
                    actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
                    actorName: actor.userName,
                    at: now,
                  },
                },
              }
            : {}),
        },
        { new: true },
      );
      if (!updatedDraft) {
        skippedCount += 1;
        continue;
      }
      if (input.issueImmediately) issuedCount += 1;
      ticket = updatedDraft;
    } else {
      const preId = new Types.ObjectId();
      const tokenHash = input.issueImmediately
        ? hashVerificationToken(deriveVerificationToken(collegeId, String(preId), now, htNum))
        : undefined;
      try {
        const created = await HallTicket.create({
          _id: preId,
          collegeId,
          studentId: stuOid,
          semesterId: semId,
          examSessionId: pinned.session._id,
          hallTicketNumber: htNum,
          examType: mappedExamType,
          courses: courseSnaps,
          studentSnapshot: stuSnap.snapshot,
          sessionSnapshot: {
            code: pinned.session.code,
            name: pinned.session.name,
            examType: pinned.session.examType,
            policyVersion: pinned.version.version,
          },
          eligibilityStatus: 'eligible',
          status: input.issueImmediately ? 'issued' : 'draft',
          ...(input.issueImmediately
            ? {
                issuedAt: now,
                issuedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
                verificationTokenHash: tokenHash,
              }
            : {}),
          history: [
            {
              action: input.issueImmediately ? 'issued' : 'generated',
              hallTicketNumber: htNum,
              actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
              actorName: actor.userName,
              at: now,
            },
          ],
        });
        if (input.issueImmediately) issuedCount += 1;
        ticket = created;
        generatedCount += 1;
      } catch (err: any) {
        if (err?.code === 11000 || err?.code === 11001) {
          const raced = await HallTicket.findOne({ collegeId, studentId: stuOid, examSessionId: pinned.session._id });
          if (raced) {
            skippedCount += 1;
            tickets.push(raced);
            continue;
          }
        }
        throw err;
      }
    }
    tickets.push(ticket);
  }

  await createAuditLog({
    collegeId,
    entityType: 'HallTicket',
    entityId: String(pinned.session._id),
    entityName: `HallTickets-${pinned.session.code}`,
    action: input.issueImmediately ? 'publish' : 'create',
    changes: [
      { field: 'generatedCount', displayName: 'Generated Drafts', oldValue: 0, newValue: generatedCount },
      { field: 'issuedCount', displayName: 'Issued', oldValue: 0, newValue: issuedCount },
    ],
    performedBy: actor.userName,
  });

  return { generatedCount, issuedCount, skippedCount, tickets };
}

export async function issueSessionHallTickets(
  collegeId: string,
  input: { examSessionId: string; ticketIds?: string[] },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (['draft', 'completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot issue hall tickets for a ${pinned.session.status} examination session`);
  }
  const filter: Record<string, unknown> = {
    collegeId,
    examSessionId: pinned.session._id,
    status: 'draft',
  };
  await scopeViaStudents(filter, scope, collegeId, Student);
  if (input.ticketIds?.length) {
    filter.$and = [...((filter.$and as any[]) ?? []), { _id: { $in: input.ticketIds.map((id) => new Types.ObjectId(id)) } }];
  }
  scopeNotApplicable(filter);

  const drafts = await HallTicket.find(filter);
  let issuedCount = 0;
  let blockedCount = 0;
  const blockedDetails: Array<{ studentId: string; hallTicketNumber: string; reason: string }> = [];

  for (const ticket of drafts) {
    const regs = await ExamRegistration.find({
      collegeId,
      examSessionId: pinned.session._id,
      studentId: ticket.studentId,
      status: 'approved',
    }).lean();

    const eligibleRegs: any[] = [];
    let lastFailReason = 'Eligibility check failed';
    for (const r of regs) {
      const ev = await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
      if (ev.decision.isEligible) eligibleRegs.push(r);
      else if (ev.decision.reasons?.length) lastFailReason = ev.decision.reasons.join('; ');
    }

    if (eligibleRegs.length === 0) {
      blockedCount += 1;
      blockedDetails.push({
        studentId: String(ticket.studentId),
        hallTicketNumber: ticket.hallTicketNumber,
        reason: lastFailReason,
      });
      continue;
    }

    const now = new Date();
    const courseSnaps = await buildHallTicketCourseSnapshot(collegeId, pinned.session._id, ticket.studentId, eligibleRegs);
    const token = deriveVerificationToken(collegeId, String(ticket._id), now, ticket.hallTicketNumber);
    const tokenHash = hashVerificationToken(token);

    const updated = await HallTicket.findOneAndUpdate(
      { _id: ticket._id, collegeId, status: 'draft' },
      {
        $set: {
          status: 'issued',
          issuedAt: now,
          issuedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          courses: courseSnaps,
          eligibilityStatus: 'eligible',
          verificationTokenHash: tokenHash,
        },
        $push: {
          history: {
            action: 'issued',
            hallTicketNumber: ticket.hallTicketNumber,
            actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
            actorName: actor.userName,
            at: now,
          },
        },
      },
      { new: true },
    );
    if (updated) issuedCount += 1;
  }

  await createAuditLog({
    collegeId,
    entityType: 'HallTicket',
    entityId: String(pinned.session._id),
    entityName: `Issue-${pinned.session.code}`,
    action: 'publish',
    changes: [
      { field: 'issuedCount', displayName: 'Issued Hall Tickets', oldValue: 0, newValue: issuedCount },
      { field: 'blockedCount', displayName: 'Blocked', oldValue: 0, newValue: blockedCount },
    ],
    performedBy: actor.userName,
  });

  return { issuedCount, blockedCount, blockedDetails };
}

export async function revokeSessionHallTicket(
  collegeId: string,
  ticketId: string,
  reason: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(ticketId)) throw new AppError(400, 'Invalid hall ticket identifier');
  const existing = await HallTicket.findOne({ _id: ticketId, collegeId });
  if (!existing) throw new AppError(404, 'Hall ticket not found');
  await assertStudentVisible(collegeId, String(existing.studentId), scope);
  if (existing.examSessionId) {
    const pinned = await loadPinnedSessionPolicy(collegeId, String(existing.examSessionId));
    if (['completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
      throw new AppError(409, `Cannot revoke hall tickets on a ${pinned.session.status} examination session`);
    }
  }
  if (existing.status !== 'issued') {
    throw new AppError(409, `Only issued hall tickets can be revoked (current status: ${existing.status})`);
  }

  const now = new Date();
  const updated = await HallTicket.findOneAndUpdate(
    { _id: ticketId, collegeId, status: 'issued' },
    {
      $set: {
        status: 'revoked',
        revocationReason: reason,
        revokedAt: now,
        revokedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
      },
      $push: {
        history: {
          action: 'revoked',
          hallTicketNumber: existing.hallTicketNumber,
          reason,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: now,
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Hall ticket status changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'HallTicket',
    entityId: String(updated._id),
    entityName: updated.hallTicketNumber,
    studentId: updated.studentId as any,
    action: 'update',
    changes: [
      { field: 'status', displayName: 'Status', oldValue: 'issued', newValue: 'revoked' },
      { field: 'reason', displayName: 'Revocation Reason', oldValue: null, newValue: reason },
    ],
    performedBy: actor.userName,
  });

  return updated;
}

export async function reissueSessionHallTicket(
  collegeId: string,
  ticketId: string,
  reason: string,
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (scope?.selfOnly) throw new AppError(403, 'Access denied');
  if (!Types.ObjectId.isValid(ticketId)) throw new AppError(400, 'Invalid hall ticket identifier');
  const existing = await HallTicket.findOne({ _id: ticketId, collegeId });
  if (!existing) throw new AppError(404, 'Hall ticket not found');
  if (!existing.examSessionId) throw new AppError(409, 'Legacy un-sessioned hall ticket cannot be reissued here');
  await assertStudentVisible(collegeId, String(existing.studentId), scope);
  if (existing.status === 'draft') {
    throw new AppError(409, 'Draft hall ticket should be issued normally rather than reissued');
  }

  const pinned = await loadPinnedSessionPolicy(collegeId, String(existing.examSessionId));
  if (['draft', 'completed', 'archived', 'cancelled'].includes(pinned.session.status)) {
    throw new AppError(409, `Cannot reissue hall tickets for a ${pinned.session.status} examination session`);
  }
  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: existing.studentId,
    status: 'approved',
  }).lean();

  const eligibleRegs: any[] = [];
  for (const r of regs) {
    const ev = await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
    if (ev.decision.isEligible) eligibleRegs.push(r);
  }
  if (eligibleRegs.length === 0) {
    throw new AppError(409, 'Student no longer meets eligibility/fee requirements for Hall Ticket reissue');
  }

  const now = new Date();
  const newNumber = await nextHallTicketNumber(collegeId, pinned.session.code);
  const [courseSnaps, stuSnap] = await Promise.all([
    buildHallTicketCourseSnapshot(collegeId, pinned.session._id, existing.studentId, eligibleRegs),
    buildStudentSnapshot(collegeId, existing.studentId),
  ]);
  const newToken = deriveVerificationToken(collegeId, String(existing._id), now, newNumber);
  const newTokenHash = hashVerificationToken(newToken);
  const prevNumber = existing.hallTicketNumber;

  const prevReissue = existing.reissueCount ?? 0;
  const updated = await HallTicket.findOneAndUpdate(
    {
      _id: ticketId,
      collegeId,
      status: existing.status,
      hallTicketNumber: prevNumber,
      ...(prevReissue === 0
        ? { $or: [{ reissueCount: 0 }, { reissueCount: { $exists: false } }] }
        : { reissueCount: prevReissue }),
    },
    {
      $set: {
        hallTicketNumber: newNumber,
        status: 'issued',
        issuedAt: now,
        issuedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
        courses: courseSnaps,
        studentSnapshot: stuSnap.snapshot,
        sessionSnapshot: {
          code: pinned.session.code,
          name: pinned.session.name,
          examType: pinned.session.examType,
          policyVersion: pinned.version.version,
        },
        eligibilityStatus: 'eligible',
        verificationTokenHash: newTokenHash,
      },
      $unset: {
        revocationReason: '',
        revokedAt: '',
        revokedBy: '',
      },
      $inc: { reissueCount: 1 },
      $push: {
        history: {
          action: 'reissued',
          hallTicketNumber: newNumber,
          reason: `Reissued (replaced ${prevNumber}): ${reason}`,
          actorId: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          actorName: actor.userName,
          at: now,
        },
      },
    },
    { new: true },
  );
  if (!updated) throw new AppError(409, 'Hall ticket changed concurrently');

  await createAuditLog({
    collegeId,
    entityType: 'HallTicket',
    entityId: String(updated._id),
    entityName: updated.hallTicketNumber,
    studentId: updated.studentId as any,
    action: 'update',
    changes: [
      { field: 'hallTicketNumber', displayName: 'Hall Ticket Number', oldValue: prevNumber, newValue: newNumber },
      { field: 'reason', displayName: 'Reissue Reason', oldValue: null, newValue: reason },
    ],
    performedBy: actor.userName,
  });

  return updated;
}

async function appendHallTicketToPdf(
  renderer: PdfRenderer,
  collegeName: string,
  ticket: any,
  accommodations: any[],
  isFirstPage: boolean,
) {
  const collegeId = String(ticket.collegeId);
  const token =
    ticket.status === 'issued' && ticket.issuedAt
      ? deriveVerificationToken(collegeId, String(ticket._id), new Date(ticket.issuedAt), ticket.hallTicketNumber)
      : 'DRAFT-UNVERIFIED';
  const rawVerifyUrl = `${process.env.PUBLIC_PORTAL_URL || 'https://verify.juvion.local'}/api/public/hall-tickets/verify/${token}`;
  const verifyUrl = Buffer.byteLength(rawVerifyUrl, 'utf8') <= 106 ? rawVerifyUrl : `/api/public/hall-tickets/verify/${token}`;

  if (!isFirstPage) {
    renderer.custom((doc) => doc.addPage());
  }

  renderer
    .header({
      title: `${collegeName} — ADMIT CARD / HALL TICKET`,
      subtitle: `${ticket.sessionSnapshot?.name ?? 'Examination'} (${ticket.sessionSnapshot?.code ?? ''}) | ${(ticket.reissueCount ?? 0) > 0 ? `REISSUED (#${ticket.reissueCount})` : 'ORIGINAL'}`,
    })
    .keyValueBlock(
      [
        { label: 'Hall Ticket #', value: ticket.hallTicketNumber },
        { label: 'Status', value: String(ticket.status).toUpperCase() },
        { label: 'Student Name', value: ticket.studentSnapshot?.name ?? 'Student' },
        { label: 'Roll Number', value: ticket.studentSnapshot?.rollNumber ?? ticket.studentSnapshot?.registrationNumber ?? 'N/A' },
        { label: 'Programme', value: ticket.studentSnapshot?.programmeName ?? 'N/A' },
        { label: 'Exam Type', value: String(ticket.examType).toUpperCase() },
      ],
      { columns: 2 },
    )
    .custom((doc) => {
      if (ticket.status === 'issued') {
        const y = doc.y;
        const x = doc.page.width - doc.page.margins.right - 76;
        drawQrToPdf(doc, verifyUrl, x, y, 72);
        doc.font('Helvetica').fontSize(8).text('Scan QR to verify authenticity', x - 12, y + 75, { width: 96, align: 'center' });
        doc.y = Math.max(doc.y, y + 88);
      }
    })
    .table({
      title: 'Authorized Examination Schedule Snapshot',
      headers: ['Course Code', 'Course Title', 'Date', 'Time', 'Room / Seat'],
      rows: (ticket.courses ?? []).map((c: any) => [
        c.courseCode ?? String(c.courseId).slice(-6),
        c.courseName ?? 'Course',
        c.examDate ? new Date(c.examDate).toISOString().slice(0, 10) : 'TBD',
        c.startTime && c.endTime ? `${c.startTime}–${c.endTime}` : 'TBD',
        c.seatNumber ? `${c.roomName ?? ''} (${c.seatNumber})` : c.venue ?? 'TBA',
      ]),
    });

  if (accommodations.length > 0) {
    renderer.keyValueBlock(
      [
        {
          label: 'Exam Arrangements',
          value: accommodations
            .map((a) => `${a.arrangementType}${a.extraMinutes ? ` (+${a.extraMinutes}m)` : ''}`)
            .join(', '),
        },
      ],
      { columns: 2 },
    );
  }

  renderer.footer({
    left: `HT: ${ticket.hallTicketNumber}`,
    center: 'Controller of Examinations',
    right: ticket.issuedAt ? `Issued: ${new Date(ticket.issuedAt).toISOString().slice(0, 10)}` : 'DRAFT COPY',
  });
}

export async function exportHallTicketPdf(collegeId: string, ticketId: string, scope?: AuthScope) {
  if (!Types.ObjectId.isValid(ticketId)) throw new AppError(400, 'Invalid hall ticket identifier');
  const ticket = await HallTicket.findOne({ _id: ticketId, collegeId }).lean();
  if (!ticket) throw new AppError(404, 'Hall ticket not found');
  await assertStudentVisible(collegeId, String(ticket.studentId), scope);
  if (isSelfScoped(scope) && ticket.status !== 'issued') {
    throw new AppError(404, 'Issued hall ticket not found');
  }

  const [college, acc] = await Promise.all([
    College.findById(collegeId).select('name').lean(),
    ticket.examSessionId
      ? ExamAccommodation.find({ collegeId, examSessionId: ticket.examSessionId, studentId: ticket.studentId, status: 'approved' })
          .select('arrangementType extraMinutes')
          .lean()
      : Promise.resolve([]),
  ]);

  const renderer = new PdfRenderer({ compress: true });
  await appendHallTicketToPdf(renderer, college?.name ?? 'Examination Branch', ticket, acc, true);
  return {
    buffer: await renderer.build(),
    filename: `${ticket.hallTicketNumber}.pdf`,
  };
}

export async function exportBulkHallTicketsPdf(collegeId: string, examSessionId: string, scope?: AuthScope) {
  if (scope?.selfOnly) throw new AppError(403, 'Students can only download their individual issued hall ticket');
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const filter: Record<string, unknown> = { collegeId, examSessionId: pinned.session._id, status: 'issued' };
  await scopeViaStudents(filter, scope, collegeId, Student);
  scopeNotApplicable(filter);

  const tickets = await HallTicket.find(filter).sort({ hallTicketNumber: 1 }).limit(200).lean();
  if (tickets.length === 0) throw new AppError(404, 'No issued hall tickets found in this session');

  const college = await College.findById(collegeId).select('name').lean();
  const renderer = new PdfRenderer({ compress: true });
  for (let i = 0; i < tickets.length; i++) {
    const t = tickets[i]!;
    const acc = await ExamAccommodation.find({
      collegeId,
      examSessionId: pinned.session._id,
      studentId: t.studentId,
      status: 'approved',
    })
      .select('arrangementType extraMinutes')
      .lean();
    await appendHallTicketToPdf(renderer, college?.name ?? 'Examination Branch', t, acc, i === 0);
  }

  return {
    buffer: await renderer.build(),
    filename: `hall-tickets-${pinned.session.code}.pdf`,
  };
}

/**
 * Unauthenticated public Hall Ticket verification endpoint backing printed QR codes.
 * Returns strictly minimal validity & document status — zero personal contact details,
 * grades, attendance, financial balances, or confidential incident/medical records.
 */
export async function verifyPublicHallTicket(token: string) {
  const clean = String(token ?? '').trim();
  if (!clean || clean.length < 16 || clean.length > 128) {
    throw new AppError(400, 'Invalid verification token format');
  }
  const tokenHash = hashVerificationToken(clean);
  const ticket = await HallTicket.findOne({ verificationTokenHash: tokenHash })
    .select('status hallTicketNumber examType issuedAt revokedAt sessionSnapshot studentSnapshot courses')
    .lean();
  if (!ticket) {
    return {
      valid: false,
      status: 'not_found',
      message: 'No matching hall ticket record exists or the verification code has been superseded.',
    };
  }

  const rawRoll = ticket.studentSnapshot?.rollNumber ?? ticket.studentSnapshot?.registrationNumber ?? '';
  const maskedRoll = rawRoll.length > 4
    ? `${'*'.repeat(rawRoll.length - 4)}${rawRoll.slice(-4)}`
    : rawRoll
      ? `${rawRoll.slice(0, 1)}***`
      : '';

  return {
    valid: ticket.status === 'issued',
    status: ticket.status,
    hallTicketNumber: ticket.hallTicketNumber,
    sessionCode: ticket.sessionSnapshot?.code ?? null,
    examType: ticket.examType,
    maskedStudentCode: maskedRoll,
    courseCount: (ticket.courses ?? []).length,
    issuedAt: ticket.issuedAt ?? null,
    revokedAt: ticket.status === 'revoked' ? ticket.revokedAt ?? null : null,
  };
}
