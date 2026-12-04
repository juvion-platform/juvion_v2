import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { createAuditLog } from '../../shared/audit';
import type { AuthScope } from '../../shared/rbac/types';
import { Invoice } from '../../models/finance/Invoice';
import { InvoiceLineItem } from '../../models/finance/InvoiceLineItem';
import { StudentFeeAccount } from '../../models/finance/StudentFeeAccount';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { CondonationRequest } from '../../models/academic-ops/CondonationRequest';
import { Student } from '../../models/people/Student';
import { Branch } from '../../models/academic-structure/Branch';
import { loadPinnedSessionPolicy } from './exam-policy-pin';
import { evaluateStudentSessionFeeEvidence, toPaise } from './exam-payment-evidence';
import { evaluateAndPersistRegistrationEligibility } from './exam-eligibility-service';

export type ExamFeeKind = 'regular' | 'supplementary' | 'improvement' | 'condonation';

interface FeeLineSpec {
  deterministicKey: string;
  description: string;
  grossAmount: number;
  concessionApplied: number;
  netAmount: number;
}

export async function calculateServerFeeForStudent(
  collegeId: string,
  studentId: string,
  pinned: Awaited<ReturnType<typeof loadPinnedSessionPolicy>>,
  requestedKind?: ExamFeeKind,
) {
  const { session, version } = pinned;
  const feeKind: ExamFeeKind =
    requestedKind ??
    (['supplementary', 'improvement'].includes(session.examType)
      ? (session.examType as ExamFeeKind)
      : 'regular');

  const expectedKind = ['supplementary', 'improvement'].includes(session.examType) ? session.examType : 'regular';
  if (feeKind !== 'condonation' && feeKind !== expectedKind) {
    throw new AppError(400, 'Fee kind must match the examination session type');
  }

  const feeConfig = version.feeConfig;
  if (!feeConfig) {
    throw new AppError(409, 'Pinned Examination Policy version has no feeConfig');
  }

  const regs = await ExamRegistration.find({
    collegeId,
    studentId,
    examSessionId: session._id,
    status: { $nin: ['rejected', 'cancelled'] },
  })
    .populate('courseId', 'code name type')
    .lean();

  if (feeKind !== 'condonation' && regs.length === 0) {
    throw new AppError(400, 'Student has no active registrations in this examination session');
  }

  const lines: FeeLineSpec[] = [];

  if (feeKind === 'condonation') {
    const hasApprovedCondonation = await CondonationRequest.exists({
      collegeId: new Types.ObjectId(collegeId),
      examSessionId: session._id,
      studentId: new Types.ObjectId(studentId),
      status: 'approved',
    });
    if (!hasApprovedCondonation) {
      throw new AppError(400, 'Student has no approved condonation request in this examination session');
    }
    if (feeConfig.condonationFeeAmount === undefined || feeConfig.condonationFeeAmount === null) {
      throw new AppError(409, 'Pinned policy version does not configure a condonation fee amount');
    }
    const amt = Number(feeConfig.condonationFeeAmount);
    lines.push({
      deterministicKey: 'condonation-fee',
      description: `${session.code} Attendance Condonation Fee`,
      grossAmount: amt,
      concessionApplied: 0,
      netAmount: amt,
    });
  } else {
    const practicalCount = regs.filter((r: any) => ['lab', 'practical'].includes(r.courseId?.type)).length;
    const theoryCount = regs.length - practicalCount;

    if (feeKind === 'regular') {
      const basis = feeConfig.feeBasis ?? 'flat';
      if (basis === 'per_course') {
        const amt = Number(feeConfig.regularFeeAmount) * Math.max(1, theoryCount);
        lines.push({
          deterministicKey: 'regular-per-course',
          description: `${session.code} Regular Exam Fee (${theoryCount} subject(s))`,
          grossAmount: amt,
          concessionApplied: 0,
          netAmount: amt,
        });
      } else {
        const amt = Number(feeConfig.regularFeeAmount);
        lines.push({
          deterministicKey: 'regular-base',
          description: `${session.code} Regular Examination Fee`,
          grossAmount: amt,
          concessionApplied: 0,
          netAmount: amt,
        });
      }

      if (practicalCount > 0 && feeConfig.practicalFeePerCourse !== undefined && feeConfig.practicalFeePerCourse > 0) {
        const pAmt = Number(feeConfig.practicalFeePerCourse) * practicalCount;
        lines.push({
          deterministicKey: 'practical-subjects',
          description: `${session.code} Practical Exam Fee (${practicalCount} practical(s))`,
          grossAmount: pAmt,
          concessionApplied: 0,
          netAmount: pAmt,
        });
      }
    } else if (feeKind === 'supplementary') {
      const perCourse = Number(feeConfig.supplementaryFeePerCourse);
      const amt = perCourse * regs.length;
      lines.push({
        deterministicKey: 'supplementary-courses',
        description: `${session.code} Supplementary Fee (${regs.length} course(s) × ₹${perCourse})`,
        grossAmount: amt,
        concessionApplied: 0,
        netAmount: amt,
      });
    } else if (feeKind === 'improvement') {
      const perCourse = Number(feeConfig.improvementFeePerCourse);
      const amt = perCourse * regs.length;
      lines.push({
        deterministicKey: 'improvement-courses',
        description: `${session.code} Improvement Fee (${regs.length} course(s) × ₹${perCourse})`,
        grossAmount: amt,
        concessionApplied: 0,
        netAmount: amt,
      });
    }

    // Late registration surcharge if any registration occurred after closeAt
    const closeAt = new Date(session.registrationCloseAt);
    const hasLateReg = regs.some((r) => new Date(r.registeredAt) > closeAt);
    if (hasLateReg && Number(feeConfig.lateFeeAmount ?? 0) > 0) {
      const lateAmt = Number(feeConfig.lateFeeAmount);
      lines.push({
        deterministicKey: 'late-surcharge',
        description: `${session.code} Late Registration Fee`,
        grossAmount: lateAmt,
        concessionApplied: 0,
        netAmount: lateAmt,
      });
    }
  }

  const grossTotal = lines.reduce((sum, l) => sum + l.grossAmount, 0);

  // Server-resolved approved waiver (bounded <= grossTotal)
  let approvedWaiverAmount = 0;
  const zeroChargeAuthorized = regs.some((r) => Boolean(r.zeroChargeAuthorized));
  if (feeConfig.waiverSupported !== false) {
    const approvedWaiverReg = regs.find((r) => r.feeWaiver?.approved);
    if (approvedWaiverReg?.feeWaiver) {
      const requested = approvedWaiverReg.feeWaiver.waiverAmount ?? grossTotal;
      approvedWaiverAmount = Math.min(grossTotal, Math.max(0, Number(requested)));
    }
  }

  const netPayablePaise = zeroChargeAuthorized ? 0 : Math.max(0, toPaise(grossTotal) - toPaise(approvedWaiverAmount));
  const netPayable = netPayablePaise / 100;

  let remainingConcessionPaise = Math.max(0, toPaise(grossTotal) - netPayablePaise);
  for (const line of lines) {
    const lineGrossPaise = toPaise(line.grossAmount);
    const concessionPaise = Math.min(lineGrossPaise, remainingConcessionPaise);
    line.concessionApplied = concessionPaise / 100;
    line.netAmount = (lineGrossPaise - concessionPaise) / 100;
    remainingConcessionPaise -= concessionPaise;
  }
  return {
    feeKind,
    registrationIds: regs.map((r) => String(r._id)),
    courseCount: regs.length,
    lines,
    grossTotal,
    concessionApplied: zeroChargeAuthorized ? grossTotal : toPaise(approvedWaiverAmount) / 100,
    netPayable,
    zeroChargeAuthorized,
  };
}

function examInvoiceNumber(sessionCode: string, feeKind: ExamFeeKind, studentId: string): string {
  const cleanCode = sessionCode.replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase();
  const suffix = `${Date.now().toString(36).slice(-4)}${Math.floor(Math.random() * 100)}`.toUpperCase();
  return `EXF-${cleanCode}-${feeKind.slice(0, 3).toUpperCase()}-${studentId.slice(-4).toUpperCase()}-${suffix}`;
}

/**
 * Generates or deterministically recovers an examination fee Invoice.
 * Protocol (Phase 2 Data H1):
 *   1. Reserve unique active invoice identity in `status: 'initializing'`.
 *   2. Upsert deterministic `InvoiceLineItem`s keyed by `(collegeId, invoiceId, deterministicKey)`.
 *   3. Atomically debit `StudentFeeAccount` guarded by `{ appliedInvoiceIds: { $ne: invoiceId } }`.
 *   4. Activate invoice status `'initializing'` -> `'generated'` (or `'paid'` if netPayable === 0).
 */
export async function generateOrRecoverExamFeeInvoice(
  collegeId: string,
  studentId: string,
  pinned: Awaited<ReturnType<typeof loadPinnedSessionPolicy>>,
  requestedKind: ExamFeeKind | undefined,
  dueDateInput: string | undefined,
  actor: { userId?: string; userName: string },
  crashHookStage?: 'after_invoice' | 'after_lines' | 'after_account',
) {
  const collegeOid = new Types.ObjectId(collegeId);
  const studentOid = new Types.ObjectId(studentId);
  const sessionOid = pinned.session._id;
  const expectedKind = ['supplementary', 'improvement'].includes(pinned.session.examType)
    ? (pinned.session.examType as ExamFeeKind)
    : 'regular';
  const resolvedKind: ExamFeeKind = requestedKind ?? expectedKind;
  if (resolvedKind !== 'condonation' && resolvedKind !== expectedKind) {
    throw new AppError(400, 'Fee kind must match the examination session type');
  }
  const idempotencyKey = `${collegeId}:${String(sessionOid)}:${studentId}:${resolvedKind}`;

  // Step 1: Acquire or locate existing active invoice BEFORE calculating from live registrations
  let invoice = await Invoice.findOne({
    collegeId: collegeOid,
    studentId: studentOid,
    examSessionId: sessionOid,
    examFeeKind: resolvedKind,
    isActiveExamInvoice: true,
  });

  if (invoice?.metadata?.pendingExamWaiver) {
    throw new AppError(409, 'A fee waiver is pending recovery; retry the waiver operation');
  }

  let breakdown: Awaited<ReturnType<typeof calculateServerFeeForStudent>>;
  if (invoice && invoice.status !== 'initializing') {
    breakdown =
      (invoice.metadata?.billingSnapshot as typeof breakdown | undefined) ??
      (await calculateServerFeeForStudent(collegeId, studentId, pinned, resolvedKind));
    return { invoice, created: false, recovered: false, breakdown };
  }

  if (invoice?.status === 'initializing' && invoice.metadata?.billingSnapshot) {
    breakdown = invoice.metadata.billingSnapshot as typeof breakdown;
  } else {
    breakdown = await calculateServerFeeForStudent(collegeId, studentId, pinned, resolvedKind);
  }

  const dueDate = dueDateInput ? new Date(dueDateInput) : new Date(Date.now() + 14 * 86_400_000);
  let createdNew = false;

  if (!invoice) {
    try {
      invoice = await Invoice.create({
        collegeId: collegeOid,
        invoiceNumber: examInvoiceNumber(pinned.session.code, breakdown.feeKind, studentId),
        studentId: studentOid,
        type: 'fee',
        items: breakdown.lines.map((l) => ({ description: l.description, amount: l.netAmount })),
        totalAmount: breakdown.grossTotal,
        concessionApplied: breakdown.concessionApplied,
        netPayable: breakdown.netPayable,
        dueDate,
        status: 'initializing',
        issuedDate: new Date(),
        examType: breakdown.feeKind === 'condonation' ? pinned.session.examType : breakdown.feeKind,
        semesterId: pinned.session.semesterIds?.[0],
        examSessionId: sessionOid,
        examFeeKind: breakdown.feeKind,
        isActiveExamInvoice: true,
        idempotencyKey,
        metadata: {
          examSessionId: String(sessionOid),
          examSessionCode: pinned.session.code,
          examPolicyVersion: pinned.version.version,
          feeKind: breakdown.feeKind,
          billingSnapshot: breakdown,
        },
      });
      createdNew = true;
    } catch (err: any) {
      if (err?.code === 11000) {
        invoice = await Invoice.findOne({
          collegeId: collegeOid,
          studentId: studentOid,
          examSessionId: sessionOid,
          examFeeKind: breakdown.feeKind,
          isActiveExamInvoice: true,
        });
      } else {
        throw err;
      }
    }
  }

  if (!invoice) throw new AppError(500, 'Failed to allocate exam fee invoice');

  if (invoice.metadata?.pendingExamWaiver) throw new AppError(409, 'A fee waiver is pending recovery; retry the waiver operation');

  // If invoice already finished initializing & is active/paid, return idempotently without re-charging
  if (invoice.status !== 'initializing') {
    return { invoice, created: false, recovered: false, breakdown };
  }

  if (crashHookStage === 'after_invoice') {
    throw new Error('Injected crash after_invoice for recovery test');
  }

  // Recovery uses the original billing snapshot, even if registrations or waivers changed.
  // Repricing is a separate authorized workflow; it must never rewrite an already posted debit.
  const frozen = invoice.metadata?.billingSnapshot as typeof breakdown | undefined;
  if (frozen) {
    breakdown = frozen;
  } else {
    const existingLines = await InvoiceLineItem.find({ collegeId: collegeOid, invoiceId: invoice._id }).lean();
    if (
      !existingLines.length ||
      existingLines.some((line) => !line.deterministicKey) ||
      toPaise(existingLines.reduce((sum, line) => sum + Number(line.netAmount), 0)) !== toPaise(invoice.netPayable ?? invoice.totalAmount)
    ) {
      throw new AppError(409, 'Legacy initializing invoice requires billing reconciliation before recovery');
    }
    breakdown = { ...breakdown, grossTotal: invoice.totalAmount,
      concessionApplied: Number(invoice.concessionApplied ?? 0), netPayable: Number(invoice.netPayable ?? invoice.totalAmount),
      lines: existingLines.map(line => ({ deterministicKey: line.deterministicKey!, description: line.description,
        grossAmount: line.grossAmount, concessionApplied: line.concessionApplied, netAmount: line.netAmount })) };
  }

  for (const line of breakdown.lines) {
    await InvoiceLineItem.findOneAndUpdate(
      { collegeId: collegeOid, invoiceId: invoice._id, deterministicKey: line.deterministicKey, examWaiverVersion: { $exists: false } },
      {
        $set: {
          description: line.description,
          grossAmount: line.grossAmount,
          concessionApplied: line.concessionApplied,
          netAmount: line.netAmount,
        },
        $setOnInsert: {
          collegeId: collegeOid,
          invoiceId: invoice._id,
          deterministicKey: line.deterministicKey,
          scholarshipAllocated: 0,
          status: 'active',
        },
      },
      { upsert: true, new: true },
    ).catch(async (err: any) => {
      if (err?.code === 11000) {
        return InvoiceLineItem.findOne({
          collegeId: collegeOid,
          invoiceId: invoice._id,
          deterministicKey: line.deterministicKey,
        });
      }
      throw err;
    });
  }

  if (crashHookStage === 'after_lines') {
    throw new Error('Injected crash after_lines for recovery test');
  }

  // Step 3: Idempotently update StudentFeeAccount using appliedInvoiceIds CAS marker
  const netDebit = Number(invoice.netPayable ?? invoice.totalAmount);
  if (netDebit > 0) {
    await StudentFeeAccount.updateOne(
      { collegeId: collegeOid, studentId: studentOid },
      { $setOnInsert: { collegeId: collegeOid, studentId: studentOid, totalDue: 0, totalPaid: 0, totalWaived: 0, totalRefunded: 0, balance: 0, appliedInvoiceIds: [] } },
      { upsert: true },
    ).catch((err: any) => {
      if (err?.code !== 11000) throw err;
    });
    await StudentFeeAccount.updateOne(
      { collegeId: collegeOid, studentId: studentOid, appliedInvoiceIds: { $ne: invoice._id } },
      {
        $inc: { totalDue: netDebit, balance: netDebit },
        $addToSet: { appliedInvoiceIds: invoice._id },
      },
    );
  }

  if (crashHookStage === 'after_account') {
    throw new Error('Injected crash after_account for recovery test');
  }

  // Step 4: Activate payable invoice & link source registrations/condonation (fenced against concurrent pendingExamWaiver)
  const finalStatus = netDebit === 0 ? 'paid' : 'generated';
  const activated = await Invoice.findOneAndUpdate(
    { _id: invoice._id, collegeId: collegeOid, status: 'initializing', 'metadata.pendingExamWaiver': { $exists: false } },
    { $set: { status: finalStatus, issuedDate: new Date() } },
    { new: true },
  );
  const finalInvoice = activated ?? (await Invoice.findOne({ _id: invoice._id, collegeId: collegeOid })) ?? invoice;

  if (breakdown.feeKind === 'condonation') {
    await CondonationRequest.updateMany(
      { collegeId: collegeOid, examSessionId: sessionOid, studentId: studentOid, status: 'approved' },
      { $set: { feeInvoiceId: finalInvoice._id } },
    );
  } else {
    await ExamRegistration.updateMany(
      { collegeId: collegeOid, examSessionId: sessionOid, studentId: studentOid, status: { $nin: ['rejected', 'cancelled'] } },
      { $set: { feeInvoiceId: finalInvoice._id } },
    );
  }

  if (activated) {
    await createAuditLog({
      collegeId,
      entityType: 'Invoice',
      entityId: String(finalInvoice._id),
      entityName: finalInvoice.invoiceNumber,
      studentId: studentOid as any,
      action: 'create',
      changes: [
        { field: 'examSessionId', displayName: 'Exam Session', oldValue: null, newValue: String(sessionOid) },
        { field: 'netPayable', displayName: 'Net Payable', oldValue: null, newValue: netDebit },
      ],
      performedBy: actor.userName,
    });
  }

  return { invoice: finalInvoice, created: Boolean(createdNew && activated), recovered: Boolean(!createdNew && activated), breakdown };
}

async function resolveTargetStudentIds(
  collegeId: string,
  examSessionId: string,
  filters: { studentIds?: string[]; programmeId?: string; departmentId?: string },
  scope?: AuthScope,
): Promise<string[]> {
  if (scope?.selfOnly) {
    throw new AppError(403, 'Students and parents cannot access cohort exam fee workflows');
  }
  const regStudentIds = await ExamRegistration.distinct('studentId', {
    collegeId: new Types.ObjectId(collegeId),
    examSessionId: new Types.ObjectId(examSessionId),
    status: { $nin: ['rejected', 'cancelled'] },
  });

  const studentFilter: Record<string, unknown> = {
    collegeId: new Types.ObjectId(collegeId),
    _id: { $in: regStudentIds },
  };
  if (filters.programmeId && Types.ObjectId.isValid(filters.programmeId)) {
    studentFilter.programmeId = new Types.ObjectId(filters.programmeId);
  }

  let deptIds: string[] | null = null;
  if (scope?.departmentOnly) {
    const allowed = scope.departmentId ? [String(scope.departmentId)] : [];
    if (filters.departmentId && !allowed.includes(filters.departmentId)) {
      throw new AppError(403, 'Cannot access student fee data outside your department');
    }
    deptIds = allowed;
  } else if (filters.departmentId && Types.ObjectId.isValid(filters.departmentId)) {
    deptIds = [filters.departmentId];
  }

  if (deptIds) {
    const branches = await Branch.find({
      collegeId: new Types.ObjectId(collegeId),
      departmentId: { $in: deptIds.map((d) => new Types.ObjectId(d)) },
    })
      .select('_id')
      .lean();
    studentFilter.branchId = { $in: branches.map((b) => b._id) };
  }

  if (filters.studentIds?.length) {
    studentFilter._id = {
      $in: filters.studentIds
        .filter((id) => regStudentIds.some((rs) => String(rs) === id))
        .map((id) => new Types.ObjectId(id)),
    };
  }

  const matched = await Student.find(studentFilter).select('_id').lean();
  return matched.map((m) => String(m._id));
}

export async function previewSessionExamFees(
  collegeId: string,
  input: { examSessionId: string; feeKind?: ExamFeeKind; studentIds?: string[]; programmeId?: string; departmentId?: string },
  scope?: AuthScope,
) {
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const studentIds = await resolveTargetStudentIds(collegeId, input.examSessionId, input, scope);

  const students = studentIds.length
    ? await Student.find({ _id: { $in: studentIds.map((s) => new Types.ObjectId(s)) }, collegeId })
        .select('_id rollNumber personId')
        .populate('personId', 'name')
        .lean()
    : [];
  const stuMap = new Map<string, any>(students.map((s) => [String(s._id), s]));

  const items: any[] = [];
  for (const sid of studentIds) {
    try {
      const breakdown = await calculateServerFeeForStudent(collegeId, sid, pinned, input.feeKind);
      const ev = await evaluateStudentSessionFeeEvidence(collegeId, sid, input.examSessionId);
      const stu = stuMap.get(sid);
      items.push({
        studentId: sid,
        rollNumber: stu?.rollNumber,
        studentName: stu?.personId?.name,
        ...breakdown,
        feeClearance: ev.examFeeClearance,
        existingInvoice: ev.invoiceSummary,
      });
    } catch (err: any) {
      const stu = stuMap.get(sid);
      items.push({
        studentId: sid,
        rollNumber: stu?.rollNumber,
        studentName: stu?.personId?.name,
        error: err?.message || 'Unable to compute fee',
      });
    }
  }

  return {
    examSessionId: input.examSessionId,
    sessionCode: pinned.session.code,
    policyCode: pinned.policy.code,
    policyVersion: pinned.version.version,
    items,
  };
}

export async function generateBulkSessionExamFees(
  collegeId: string,
  input: {
    examSessionId: string;
    feeKind?: ExamFeeKind;
    studentIds?: string[];
    programmeId?: string;
    departmentId?: string;
    dueDate?: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const studentIds = await resolveTargetStudentIds(collegeId, input.examSessionId, input, scope);

  const generated: any[] = [];
  const existing: any[] = [];
  const errors: Array<{ studentId: string; error: string }> = [];

  for (const sid of studentIds) {
    try {
      const res = await generateOrRecoverExamFeeInvoice(
        collegeId,
        sid,
        pinned,
        input.feeKind,
        input.dueDate,
        actor,
      );
      if (res.created) generated.push(res.invoice);
      else existing.push(res.invoice);
    } catch (err: any) {
      errors.push({ studentId: sid, error: err?.message || 'Invoice generation failed' });
    }
  }

  return {
    examSessionId: input.examSessionId,
    generatedCount: generated.length,
    existingCount: existing.length,
    errorCount: errors.length,
    generated,
    existing,
    errors,
  };
}

export async function reconcileSessionPayments(
  collegeId: string,
  input: { examSessionId: string; studentIds?: string[] },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  const studentIds = await resolveTargetStudentIds(collegeId, input.examSessionId, input, scope);

  const updatedInvoices: string[] = [];
  let clearedCount = 0;
  let outstandingCount = 0;
  let unknownCount = 0;

  for (const sid of studentIds) {
    const regs = await ExamRegistration.find({
      collegeId,
      examSessionId: pinned.session._id,
      studentId: sid,
      status: { $nin: ['rejected', 'cancelled'] },
    }).lean();

    const ev = await evaluateStudentSessionFeeEvidence(collegeId, sid, String(pinned.session._id), {
      semesterId: regs[0] ? String(regs[0].semesterId) : undefined,
      zeroChargeAuthorized: regs.some((r) => Boolean(r.zeroChargeAuthorized)),
      feeWaiverApproved: regs.some((r) => Boolean(r.feeWaiver?.approved)),
    });

    if (ev.invoiceSummary?.invoiceId) {
      const targetStatus =
        ev.invoiceSummary.outstandingPaise === 0
          ? 'paid'
          : ev.invoiceSummary.paidPaise > 0
            ? 'partially_paid'
            : ev.invoiceSummary.status;
      if (targetStatus && targetStatus !== ev.invoiceSummary.status) {
        await Invoice.updateOne(
          { _id: ev.invoiceSummary.invoiceId, collegeId },
          { $set: { status: targetStatus } },
        );
        updatedInvoices.push(ev.invoiceSummary.invoiceId);
      }
    }

    if (ev.condonationInvoiceSummary?.invoiceId) {
      const cPaid = ev.condonationInvoiceSummary.outstandingPaise === 0;
      await CondonationRequest.updateMany(
        { collegeId, examSessionId: pinned.session._id, studentId: sid },
        { $set: { feeCleared: cPaid } },
      );
      if (cPaid && ev.condonationInvoiceSummary.status !== 'paid') {
        await Invoice.updateOne(
          { _id: ev.condonationInvoiceSummary.invoiceId, collegeId },
          { $set: { status: 'paid' } },
        );
      }
    }

    if (ev.examFeeClearance === 'cleared') clearedCount += 1;
    else if (ev.examFeeClearance === 'outstanding') outstandingCount += 1;
    else unknownCount += 1;

    for (const r of regs) {
      await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
    }
  }

  return {
    examSessionId: input.examSessionId,
    studentsChecked: studentIds.length,
    clearedCount,
    outstandingCount,
    unknownCount,
    updatedInvoicesCount: updatedInvoices.length,
  };
}

interface PendingExamWaiver {
  key: string; version: number; target: number; delta: number; status: string;
  lines: Array<{ id: string; concessionApplied: number; netAmount: number; status: string }>;
}

/** Resume the durable waiver journal; account and line projections are retry-safe. */
async function finishPendingExamWaiver(collegeId: string, invoiceId: unknown) {
  const invoice = await Invoice.findOne({ _id: invoiceId, collegeId });
  const op = invoice?.metadata?.pendingExamWaiver as PendingExamWaiver | undefined;
  if (!invoice || !op) return;
  for (const line of op.lines) {
    await InvoiceLineItem.updateOne({ _id: line.id, collegeId, invoiceId,
      $or: [{ examWaiverVersion: { $exists: false } }, { examWaiverVersion: { $lt: op.version } }] },
      { $set: { concessionApplied: line.concessionApplied, netAmount: line.netAmount, status: line.status, examWaiverVersion: op.version } });
  }
  const collegeOid = new Types.ObjectId(collegeId);
  await StudentFeeAccount.updateOne(
    { collegeId: collegeOid, studentId: invoice.studentId },
    { $setOnInsert: { collegeId: collegeOid, studentId: invoice.studentId, totalDue: 0, totalPaid: 0, totalWaived: 0, totalRefunded: 0, balance: 0, appliedInvoiceIds: [], appliedWaiverKeys: [] } },
    { upsert: true },
  ).catch((err: any) => {
    if (err?.code !== 11000) throw err;
  });
  const account = await StudentFeeAccount.findOneAndUpdate(
    { collegeId, studentId: invoice.studentId, appliedWaiverKeys: { $ne: op.key } },
    { $inc: { totalWaived: op.delta, balance: -op.delta }, $addToSet: { appliedWaiverKeys: op.key } }, { new: true });
  if (!account && !await StudentFeeAccount.exists({ collegeId, studentId: invoice.studentId, appliedWaiverKeys: op.key })) {
    throw new AppError(409, 'Exam fee account missing; waiver recovery remains pending');
  }
  await Invoice.updateOne({ _id: invoiceId, collegeId, 'metadata.pendingExamWaiver.key': op.key },
    { $set: { status: op.status, 'metadata.syncedConcessionApplied': op.target }, $unset: { 'metadata.pendingExamWaiver': '' } });
}

export async function applySessionFeeWaiver(
  collegeId: string,
  input: {
    examSessionId: string;
    studentId: string;
    registrationId?: string;
    waiverAmount?: number;
    fullWaiver?: boolean;
    zeroChargeAuthorized?: boolean;
    reason: string;
  },
  actor: { userId?: string; userName: string },
  scope?: AuthScope,
) {
  if (!Types.ObjectId.isValid(input.studentId)) {
    throw new AppError(400, 'Invalid studentId');
  }
  const pinned = await loadPinnedSessionPolicy(collegeId, input.examSessionId);
  if (scope?.departmentOnly && (!scope.departmentId || (pinned.session.departmentIds?.length && !pinned.session.departmentIds.some((d) => String(d) === scope.departmentId)))) {
    throw new AppError(403, 'Examination session is scoped to other departments');
  }
  const pending = await Invoice.findOne({ collegeId, studentId: input.studentId, examSessionId: pinned.session._id,
    'metadata.pendingExamWaiver': { $exists: true } }).select('_id').lean();
  if (pending) await finishPendingExamWaiver(collegeId, pending._id);
  const breakdown = await calculateServerFeeForStudent(collegeId, input.studentId, pinned);
  if (!pinned.version.feeConfig?.waiverSupported && breakdown.grossTotal > 0) {
    throw new AppError(409, 'Pinned Examination Policy version does not permit fee waivers or exemptions');
  }

  // Finish recovering any stuck initializing invoice BEFORE mutating waivers or balances
  const stuckInitializing = await Invoice.findOne({
    collegeId,
    studentId: input.studentId,
    examSessionId: pinned.session._id,
    examFeeKind: breakdown.feeKind,
    isActiveExamInvoice: true,
    status: 'initializing',
  }).lean();
  if (stuckInitializing) {
    await generateOrRecoverExamFeeInvoice(collegeId, input.studentId, pinned, breakdown.feeKind, undefined, actor);
  }

  const waiverAmt = input.fullWaiver || input.zeroChargeAuthorized
    ? breakdown.grossTotal
    : Math.min(breakdown.grossTotal, Math.max(0, Number(input.waiverAmount ?? 0)));

  const activeInv = await Invoice.findOne({
    collegeId,
    studentId: input.studentId,
    examSessionId: pinned.session._id,
    examFeeKind: breakdown.feeKind,
    isActiveExamInvoice: true,
    status: { $nin: ['initializing', 'cancelled', 'written_off'] },
  });

  if (activeInv) {
    const preEv = await evaluateStudentSessionFeeEvidence(collegeId, input.studentId, String(pinned.session._id));
    const paidPaise = preEv.invoiceSummary?.paidPaise ?? 0;
    const scholarship = Number(activeInv.scholarshipAllocated ?? 0);
    const maxWaivable = Math.max(0, Number(activeInv.totalAmount) - scholarship);
    const maxUnpaidWaivable = Math.max(0, (toPaise(maxWaivable) - paidPaise) / 100);
    if (toPaise(waiverAmt) > toPaise(maxUnpaidWaivable)) {
      throw new AppError(
        409,
        `Cannot waive ₹${waiverAmt.toFixed(2)}: only ₹${maxUnpaidWaivable.toFixed(2)} remains unpaid after Finance receipts (refund paid amounts via Finance)`,
      );
    }
    if (activeInv.status === 'paid' && paidPaise > 0) {
      throw new AppError(409, 'Exam invoice is already settled by payment; process refunds via Finance');
    }
  }

  const grantZeroCharge = Boolean(
    input.zeroChargeAuthorized || (input.fullWaiver && pinned.version.feeConfig?.waiverSupported),
  );

  if (activeInv) {
    const scholarship = Number(activeInv.scholarshipAllocated ?? 0);
    const maxWaivable = Math.max(0, Number(activeInv.totalAmount) - scholarship);
    const appliedWaiver = Math.min(maxWaivable, waiverAmt);
    const newNet = Math.max(0, (toPaise(maxWaivable) - toPaise(appliedWaiver)) / 100);

    const prevSynced = Number((activeInv.metadata as any)?.syncedConcessionApplied ?? activeInv.concessionApplied ?? 0);
    const preEv = await evaluateStudentSessionFeeEvidence(collegeId, input.studentId, String(pinned.session._id));
    const paidPaise = preEv.invoiceSummary?.paidPaise ?? 0;

    // Step 1: Compute updated InvoiceLineItem projections & CAS claim on Invoice (paise-exact headroom redistribution)
    const lineDocs = await InvoiceLineItem.find({ collegeId, invoiceId: activeInv._id, status: { $ne: 'cancelled' } });
    const nextItems: Array<{ description: string; amount: number }> = [];
    const lineUpdates: Array<{ id: unknown; concessionApplied: number; netAmount: number; status: 'active' | 'waived' | 'adjusted' }> = [];
    const capPaiseList = lineDocs.map((li) => Math.max(0, toPaise(li.grossAmount) - toPaise(li.scholarshipAllocated)));
    const totalWaivePaise = toPaise(appliedWaiver);
    const maxWaivablePaise = toPaise(maxWaivable);
    const sharePaiseList = capPaiseList.map((cap) =>
      maxWaivablePaise > 0 ? Math.min(cap, Math.floor((cap * totalWaivePaise) / maxWaivablePaise)) : 0,
    );
    let leftoverPaise = Math.max(0, totalWaivePaise - sharePaiseList.reduce((sum, p) => sum + p, 0));
    for (let idx = lineDocs.length - 1; idx >= 0 && leftoverPaise > 0; idx--) {
      const headroom = capPaiseList[idx]! - sharePaiseList[idx]!;
      if (headroom > 0) {
        const add = Math.min(headroom, leftoverPaise);
        sharePaiseList[idx] = sharePaiseList[idx]! + add;
        leftoverPaise -= add;
      }
    }
    for (let idx = 0; idx < lineDocs.length; idx++) {
      const li = lineDocs[idx]!;
      const lineCapPaise = capPaiseList[idx]!;
      const sharePaise = sharePaiseList[idx]!;
      const netAmount = Math.max(0, lineCapPaise - sharePaise) / 100;
      const status = netAmount === 0 && appliedWaiver > 0 ? 'waived' : appliedWaiver > 0 ? 'adjusted' : 'active';
      lineUpdates.push({ id: li._id, concessionApplied: sharePaise / 100, netAmount, status });
      nextItems.push({ description: li.description, amount: netAmount });
    }

    const nextStatus =
      newNet === 0 || paidPaise >= toPaise(newNet)
        ? 'paid'
        : paidPaise > 0
          ? 'partially_paid'
          : activeInv.status === 'paid' || activeInv.status === 'partially_paid'
            ? 'generated'
            : activeInv.status;

    const pendingOperation: PendingExamWaiver = {
      key: `waiver:${String(activeInv._id)}:${new Types.ObjectId()}`, version: activeInv.__v + 1,
      target: appliedWaiver, delta: (toPaise(appliedWaiver) - toPaise(prevSynced)) / 100,
      status: nextStatus, lines: lineUpdates.map(line => ({ ...line, id: String(line.id) })),
    };
    const claimedInv = await Invoice.findOneAndUpdate(
      {
        _id: activeInv._id,
        collegeId,
        isActiveExamInvoice: true,
        status: { $nin: ['initializing', 'cancelled', 'written_off'] },
        __v: activeInv.__v,
        'metadata.pendingExamWaiver': { $exists: false },
      },
      {
        $set: {
          ...(nextItems.length > 0 ? { items: nextItems } : {}),
          concessionApplied: appliedWaiver,
          netPayable: newNet,
          status: 'initializing',
          'metadata.pendingExamWaiver': pendingOperation,
          'metadata.syncedConcessionApplied': prevSynced,
        },
        $inc: { __v: 1 },
      },
      { new: true },
    );
    if (!claimedInv) {
      throw new AppError(409, 'Exam invoice changed concurrently; retry applying fee waiver');
    }

    await finishPendingExamWaiver(collegeId, activeInv._id);
  }

  await ExamRegistration.updateMany(
    {
      collegeId,
      examSessionId: pinned.session._id,
      studentId: input.studentId,
      ...(input.registrationId ? { _id: input.registrationId } : {}),
      status: { $nin: ['rejected', 'cancelled'] },
    },
    {
      $set: {
        feeWaiver: {
          requested: true,
          approved: true,
          waiverAmount: waiverAmt,
          reason: input.reason,
          approvedBy: actor.userId ? new Types.ObjectId(actor.userId) : undefined,
          approvedAt: new Date(),
        },
        zeroChargeAuthorized: grantZeroCharge,
      },
    },
  );

  // Re-evaluate registration eligibility
  const regs = await ExamRegistration.find({
    collegeId,
    examSessionId: pinned.session._id,
    studentId: input.studentId,
    status: { $nin: ['rejected', 'cancelled'] },
  }).lean();
  for (const r of regs) {
    await evaluateAndPersistRegistrationEligibility(collegeId, r, pinned, actor);
  }

  await createAuditLog({
    collegeId,
    entityType: 'ExamRegistration',
    entityId: `${input.examSessionId}:${input.studentId}`,
    entityName: `Waiver-${pinned.session.code}`,
    studentId: input.studentId as any,
    action: 'update',
    changes: [
      { field: 'waiverAmount', displayName: 'Fee Waiver', oldValue: 0, newValue: waiverAmt },
      { field: 'reason', displayName: 'Reason', oldValue: null, newValue: input.reason },
    ],
    performedBy: actor.userName,
  });

  return { studentId: input.studentId, examSessionId: input.examSessionId, waiverAmount: waiverAmt, invoiceId: activeInv?._id };
}

export async function getSessionOutstandingFeeReport(
  collegeId: string,
  examSessionId: string,
  scope?: AuthScope,
) {
  const pinned = await loadPinnedSessionPolicy(collegeId, examSessionId);
  const studentIds = await resolveTargetStudentIds(collegeId, examSessionId, {}, scope);

  const students = studentIds.length
    ? await Student.find({ _id: { $in: studentIds.map((s) => new Types.ObjectId(s)) }, collegeId })
        .select('_id rollNumber personId')
        .populate('personId', 'name')
        .lean()
    : [];
  const stuMap = new Map<string, any>(students.map((s) => [String(s._id), s]));

  const rows: any[] = [];
  let totalBilledPaise = 0;
  let totalPaidPaise = 0;
  let totalOutstandingPaise = 0;

  for (const sid of studentIds) {
    const regs = await ExamRegistration.find({
      collegeId,
      examSessionId: pinned.session._id,
      studentId: sid,
      status: { $nin: ['rejected', 'cancelled'] },
    }).lean();
    const ev = await evaluateStudentSessionFeeEvidence(collegeId, sid, examSessionId, {
      zeroChargeAuthorized: regs.some((r) => Boolean(r.zeroChargeAuthorized)),
      feeWaiverApproved: regs.some((r) => Boolean(r.feeWaiver?.approved)),
    });
    const stu = stuMap.get(sid);
    const inv = ev.invoiceSummary;
    if (inv) {
      totalBilledPaise += inv.netPayablePaise;
      totalPaidPaise += inv.paidPaise;
      totalOutstandingPaise += inv.outstandingPaise;
    }
    rows.push({
      studentId: sid,
      rollNumber: stu?.rollNumber,
      studentName: stu?.personId?.name,
      clearanceStatus: ev.examFeeClearance,
      hasActiveFinancialHold: ev.hasActiveFinancialHold,
      invoice: inv
        ? {
            invoiceId: inv.invoiceId,
            invoiceNumber: inv.invoiceNumber,
            status: inv.status,
            netPayable: inv.netPayablePaise / 100,
            paid: inv.paidPaise / 100,
            outstanding: inv.outstandingPaise / 100,
          }
        : null,
    });
  }

  return {
    examSessionId,
    sessionCode: pinned.session.code,
    totals: {
      students: rows.length,
      billed: totalBilledPaise / 100,
      paid: totalPaidPaise / 100,
      outstanding: totalOutstandingPaise / 100,
      cleared: rows.filter((r) => r.clearanceStatus === 'cleared').length,
      due: rows.filter((r) => r.clearanceStatus === 'outstanding').length,
      unbilled: rows.filter((r) => r.clearanceStatus === 'unknown').length,
    },
    rows,
  };
}
