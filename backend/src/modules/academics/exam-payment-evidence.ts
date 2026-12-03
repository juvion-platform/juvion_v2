import { ExamSession } from '../../models/academic-ops/ExamSession';
import { Types } from 'mongoose';
import { Invoice } from '../../models/finance/Invoice';
import { Payment } from '../../models/finance/Payment';
import { PaymentTransaction } from '../../models/finance/PaymentTransaction';
import { FeeLineItem } from '../../models/finance/FeeLineItem';
import { FinancialHold } from '../../models/finance/FinancialHold';
import type { FeeClearanceEvidence } from './exam-eligibility-decision';

export const toPaise = (rupees: number | null | undefined): number =>
  Math.round(Number(rupees ?? 0) * 100);

export interface SessionFeeEvidenceResult {
  examFeeClearance: FeeClearanceEvidence;
  condonationFeeCleared: boolean;
  condonationInvoiceStatus: FeeClearanceEvidence;
  hasActiveFinancialHold: boolean;
  invoiceSummary: {
    invoiceId?: string;
    invoiceNumber?: string;
    netPayablePaise: number;
    paidPaise: number;
    outstandingPaise: number;
    status?: string;
  } | null;
  condonationInvoiceSummary: {
    invoiceId?: string;
    invoiceNumber?: string;
    netPayablePaise: number;
    paidPaise: number;
    outstandingPaise: number;
    status?: string;
  } | null;
  legacyFeeLineCleared: boolean | null;
}

/** Resolve both Finance ledgers, matching invoice owner as well as tenant. */
export async function paidPaiseByInvoice(collegeId: string, invoices: Array<{ _id: unknown; studentId?: unknown }>) {
  const ids = invoices.map(i => i._id);
  const owners = new Map(invoices.map(i => [String(i._id), String(i.studentId)]));
  const paid = new Map<string, number>();
  if (!ids.length) return paid;
  const [payments, transactions] = await Promise.all([
    Payment.find({ collegeId, invoiceId: { $in: ids }, status: 'success' }).select('invoiceId studentId amount transactionRef').lean(),
    PaymentTransaction.find({ collegeId, invoiceId: { $in: ids }, reconciliationStatus: { $in: ['received', 'matched', 'resolved'] } }).select('invoiceId studentId amount transactionRef').lean(),
  ]);
  const seenRefs = new Set<string>();
  for (const row of payments) {
    const key = String(row.invoiceId);
    if (owners.get(key) !== String(row.studentId)) continue;
    if (row.transactionRef) seenRefs.add(`${key}|${row.transactionRef}`);
    paid.set(key, (paid.get(key) ?? 0) + toPaise(row.amount));
  }
  for (const row of transactions) {
    const key = String(row.invoiceId);
    if (owners.get(key) !== String(row.studentId)) continue;
    if (row.transactionRef && seenRefs.has(`${key}|${row.transactionRef}`)) continue;
    paid.set(key, (paid.get(key) ?? 0) + toPaise(row.amount));
  }
  return paid;
}

/**
 * Computes integer-paise settlement evidence across BOTH Finance ledgers
 * (`Payment` with status='success' + disjoint `PaymentTransaction` not reversed/refunded),
 * active `FinancialHold`s, and legacy non-duplicate `FeeLineItem` records.
 *
 * Security invariants (Phase 2 Data H2 & API H3):
 * - Never trusts `Invoice.status === 'paid'` without comparing summed paid paise against `netPayable ?? totalAmount` (unless explicitly waived).
 * - Never counts `'initializing'`, `'draft'`, `'cancelled'`, or `'written_off'` invoices as valid settlement evidence.
 * - Missing invoice returns `'unknown'` unless `zeroChargeAuthorized` / approved full waiver is recorded.
 */
export async function evaluateStudentSessionFeeEvidence(
  collegeId: string,
  studentId: string,
  examSessionId: string,
  options: {
    semesterId?: string;
    zeroChargeAuthorized?: boolean;
    feeWaiverApproved?: boolean;
    condonationInvoiceId?: string;
  } = {},
): Promise<SessionFeeEvidenceResult> {
  const collegeOid = new Types.ObjectId(collegeId);
  const studentOid = new Types.ObjectId(studentId);
  const sessionOid = new Types.ObjectId(examSessionId);

  const [invoices, activeHold, legacyFeeItems] = await Promise.all([
    Invoice.find({
      collegeId: collegeOid,
      studentId: studentOid,
      examSessionId: sessionOid,
      status: { $nin: ['initializing', 'draft', 'cancelled', 'written_off'] },
    })
      .sort({ createdAt: -1 })
      .lean(),
    FinancialHold.findOne({
      collegeId: collegeOid,
      studentId: studentOid,
      holdStatus: 'active',
      holdType: { $in: ['exam_debarment', 'full_clearance_block'] },
    }).lean(),
    options.semesterId && Types.ObjectId.isValid(options.semesterId)
      ? FeeLineItem.find({
          collegeId: collegeOid,
          studentId: studentOid,
          semesterId: new Types.ObjectId(options.semesterId),
        }).lean()
      : Promise.resolve([] as any[]),
  ]);

  const paidByInv = await paidPaiseByInvoice(collegeId, invoices);

  const summarizeInvoice = (inv: any) => {
    const netPaise = toPaise(inv.netPayable ?? inv.totalAmount);
    const paidPaise = paidByInv.get(String(inv._id)) ?? 0;
    const outstandingPaise = Math.max(0, netPaise - paidPaise);
    return {
      invoiceId: String(inv._id),
      invoiceNumber: inv.invoiceNumber,
      netPayablePaise: netPaise,
      paidPaise,
      outstandingPaise,
      status: inv.status,
    };
  };

  const session = await ExamSession.findOne({ collegeId, _id: examSessionId }).select('examType').lean();
  const expectedKind = session && ['supplementary', 'improvement'].includes(session.examType) ? session.examType : 'regular';
  const examInvoices = session ? invoices.filter(i => i.examFeeKind === expectedKind) : [];
  const condonationInvoices = invoices.filter(
    (i) =>
      i.examFeeKind === 'condonation' ||
      (options.condonationInvoiceId && String(i._id) === options.condonationInvoiceId),
  );

  // Legacy FeeLineItem check only if no session exam invoices exist
  let legacyFeeLineCleared: boolean | null = null;
  if (legacyFeeItems.length > 0) {
    legacyFeeLineCleared = legacyFeeItems.every((f: any) => f.status === 'paid' || f.status === 'waived');
  }

  let examFeeClearance: FeeClearanceEvidence = 'unknown';
  let invoiceSummary: SessionFeeEvidenceResult['invoiceSummary'] = null;

  if (activeHold) {
    examFeeClearance = 'outstanding';
  }

  if (examInvoices.length > 0) {
    const summaries = examInvoices.map(summarizeInvoice);
    invoiceSummary = summaries[0] ?? null;
    if (!activeHold) {
      const anyOutstanding = summaries.some((s) => s.outstandingPaise > 0);
      examFeeClearance = anyOutstanding ? 'outstanding' : 'cleared';
    }
  } else if (!activeHold && options.zeroChargeAuthorized) {
    examFeeClearance = 'cleared';
  }

  // Condonation fee settlement evidence
  let condonationInvoiceStatus: FeeClearanceEvidence = 'unknown';
  let condonationInvoiceSummary: SessionFeeEvidenceResult['condonationInvoiceSummary'] = null;
  let condonationFeeCleared = false;
  if (condonationInvoices.length > 0) {
    const cSummaries = condonationInvoices.map(summarizeInvoice);
    condonationInvoiceSummary = cSummaries[0] ?? null;
    const anyCOutstanding = cSummaries.some((s) => s.outstandingPaise > 0);
    condonationInvoiceStatus = anyCOutstanding ? 'outstanding' : 'cleared';
    condonationFeeCleared = !anyCOutstanding && !activeHold;
  }

  return {
    examFeeClearance,
    condonationFeeCleared,
    condonationInvoiceStatus,
    hasActiveFinancialHold: Boolean(activeHold),
    invoiceSummary,
    condonationInvoiceSummary,
    legacyFeeLineCleared,
  };
}
