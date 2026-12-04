import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { IndianRupee, Receipt, RefreshCw, Eye, Award } from 'lucide-react';
import {
  type ExamFeeReportRow,
  type ExamFeePreviewRow,
  listExamSessions,
  getSessionOutstandingFeeReport,
  previewSessionExamFees,
  generateBulkSessionExamFees,
  reconcileSessionPayments,
  applySessionFeeWaiver,
} from '../../services/exams';
import StatCard from '../../components/ui/StatCard';
import DataTable from '../../components/ui/DataTable';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import { usePermission } from '../../hooks/usePermission';
import { toast } from '../../stores/toastStore';

const inp =
  'w-full border border-gray-300 rounded-lg px-3 py-1.5 text-sm bg-white focus:ring-2 focus:ring-primary-200 focus:border-primary-400 outline-none';

export default function ExamFeesPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canUpdate = usePermission('academics', 'update', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [examSessionId, setExamSessionId] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewRows, setPreviewRows] = useState<ExamFeePreviewRow[]>([]);
  const [waiverModal, setWaiverModal] = useState<{ studentId: string; label: string; maxAmount: number } | null>(null);
  const [waiverForm, setWaiverForm] = useState({ waiverAmount: 0, fullWaiver: true, reason: '' });

  const { data: sessionsData } = useQuery({
    queryKey: ['exam-sessions', 'dropdown'],
    queryFn: () => listExamSessions({ page: 1, limit: 50 }),
  });

  useEffect(() => {
    if (!examSessionId && sessionsData?.items?.length) {
      const s = sessionsData.items.find((x: any) => x.status === 'registration_open') || sessionsData.items[0];
      setExamSessionId(s._id);
    }
  }, [examSessionId, sessionsData]);

  const { data: report, isLoading } = useQuery({
    queryKey: ['exam-fees-outstanding', examSessionId],
    enabled: Boolean(examSessionId),
    queryFn: () => getSessionOutstandingFeeReport(examSessionId),
  });

  const previewMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => previewSessionExamFees({ examSessionId }),
    onSuccess: (res: any) => {
      setPreviewRows(res.items || []);
      setPreviewOpen(true);
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Fee preview failed'),
  });

  const generateMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => generateBulkSessionExamFees({ examSessionId }),
    onSuccess: (res: any) => {
      toast.success(
        `Invoices processed: ${res.generatedCount ?? 0} created, ${res.existingCount ?? 0} recovered/existing`,
      );
      setPreviewOpen(false);
      qc.invalidateQueries({ queryKey: ['exam-fees-outstanding'] });
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Invoice generation failed'),
  });

  const reconcileMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => reconcileSessionPayments({ examSessionId }),
    onSuccess: (res: any) => {
      toast.success(`Reconciled ${res.clearedCount ?? 0} cleared student accounts`);
      qc.invalidateQueries({ queryKey: ['exam-fees-outstanding'] });
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Reconciliation failed'),
  });

  const waiverMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      applySessionFeeWaiver({
        examSessionId,
        studentId: waiverModal!.studentId,
        fullWaiver: waiverForm.fullWaiver,
        waiverAmount: waiverForm.fullWaiver ? undefined : Number(waiverForm.waiverAmount),
        reason: waiverForm.reason,
      }),
    onSuccess: () => {
      toast.success('Exam fee waiver applied');
      setWaiverModal(null);
      qc.invalidateQueries({ queryKey: ['exam-fees-outstanding'] });
      qc.invalidateQueries({ queryKey: ['exam-registrations'] });
      qc.invalidateQueries({ queryKey: ['exam-dashboard'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to apply waiver'),
  });

  const summary = report?.totals;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-navy flex items-center gap-2">
            <IndianRupee size={22} className="text-emerald-600" /> Examination Fees &amp; Clearance
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Review examination fees, payment clearance and approved waivers for this session.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!examSessionId || previewMut.isPending}
            onClick={() => previewMut.mutate()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-gray-300 bg-white rounded-lg text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
          >
            <Eye size={13} /> {previewMut.isPending ? 'Calculating...' : 'Preview Server Fees'}
          </button>
          {canCreate && (
            <button
              type="button"
              disabled={!examSessionId || generateMut.isPending}
              onClick={() => generateMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
            >
              <Receipt size={13} /> {generateMut.isPending ? 'Generating...' : 'Generate Invoices'}
            </button>
          )}
          {canUpdate && (
            <button
              type="button"
              disabled={!examSessionId || reconcileMut.isPending}
              onClick={() => reconcileMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
            >
              <RefreshCw size={13} /> {reconcileMut.isPending ? 'Reconciling...' : 'Reconcile Payments'}
            </button>
          )}
        </div>
      </div>

      {/* Session Picker + Stats */}
      <div className="bg-white border border-gray-200 rounded-xl p-3 flex items-center gap-3 shadow-sm">
        <label className="text-xs font-medium text-gray-600">Session:</label>
        <select
          aria-label="Examination Session"
          value={examSessionId}
          onChange={(e) => setExamSessionId(e.target.value)}
          className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs bg-white min-w-[260px]"
        >
          {(sessionsData?.items || []).map((s: any) => (
            <option key={s._id} value={s._id}>
              {s.code} — {s.name} ({s.examType})
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Students in Scope"
          value={summary?.students ?? 0}
          icon={Receipt}
          color="bg-indigo-50 text-indigo-600"
          loading={isLoading}
        />
        <StatCard
          label="Total Billed (₹)"
          value={`₹${Number(summary?.billed ?? 0).toLocaleString('en-IN')}`}
          icon={IndianRupee}
          color="bg-blue-50 text-blue-600"
          loading={isLoading}
        />
        <StatCard
          label="Collected (₹)"
          value={`₹${Number(summary?.paid ?? 0).toLocaleString('en-IN')}`}
          icon={IndianRupee}
          color="bg-emerald-50 text-emerald-600"
          trend={`${summary?.cleared ?? 0} cleared`}
          loading={isLoading}
        />
        <StatCard
          label="Outstanding (₹)"
          value={`₹${Number(summary?.outstanding ?? 0).toLocaleString('en-IN')}`}
          icon={IndianRupee}
          color="bg-amber-50 text-amber-600"
          loading={isLoading}
        />
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm">
        <DataTable
          loading={isLoading}
          data={report?.rows || []}
          rowKey={(r: ExamFeeReportRow) => r.studentId}
          emptyMessage="No student fee billing records in this session."
          columns={[
            {
              key: 'student',
              label: 'Student',
              render: (r: ExamFeeReportRow) => (
                <div>
                  <div className="font-medium text-navy">{r.studentName || 'Student'}</div>
                  <div className="text-[11px] font-mono text-gray-500">{r.rollNumber || '—'}</div>
                </div>
              ),
            },
            {
              key: 'invoice',
              label: 'Invoice #',
              render: (r: ExamFeeReportRow) => <span className="font-mono text-xs">{r.invoice?.invoiceNumber || 'Not generated'}</span>,
            },
            {
              key: 'netPayable',
              label: 'Net Payable',
              render: (r: ExamFeeReportRow) => (
                <span className="font-mono text-xs">₹{Number(r.invoice?.netPayable ?? 0).toLocaleString('en-IN')}</span>
              ),
            },
            {
              key: 'paid',
              label: 'Paid',
              render: (r: ExamFeeReportRow) => (
                <span className="font-mono text-xs text-emerald-700">₹{Number(r.invoice?.paid ?? 0).toLocaleString('en-IN')}</span>
              ),
            },
            {
              key: 'outstanding',
              label: 'Outstanding',
              render: (r: ExamFeeReportRow) => (
                <span className={`font-mono text-xs ${Number(r.invoice?.outstanding ?? 0) > 0 ? 'text-rose-600 font-semibold' : 'text-gray-600'}`}>
                  ₹{Number(r.invoice?.outstanding ?? 0).toLocaleString('en-IN')}
                </span>
              ),
            },
            {
              key: 'clearance',
              label: 'Clearance',
              render: (r: ExamFeeReportRow) => (
                <div className="flex items-center gap-1">
                  <Badge variant={r.clearanceStatus === 'cleared' ? 'success' : r.clearanceStatus === 'outstanding' ? 'danger' : 'warning'}>
                    {r.clearanceStatus}
                  </Badge>
                  {r.hasActiveFinancialHold && <Badge variant="danger">HOLD</Badge>}
                </div>
              ),
            },
            {
              key: 'actions',
              label: 'Waiver',
              render: (r: ExamFeeReportRow) =>
                canApprove && Number(r.invoice?.outstanding ?? 0) > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setWaiverModal({
                        studentId: r.studentId,
                        label: `${r.rollNumber || ''} ${r.studentName || ''}`.trim(),
                        maxAmount: Number(r.invoice?.outstanding ?? 0),
                      });
                      setWaiverForm({ waiverAmount: Number(r.invoice?.outstanding ?? 0), fullWaiver: true, reason: '' });
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-teal-300 text-teal-700 rounded hover:bg-teal-50"
                  >
                    <Award size={12} /> Apply Waiver
                  </button>
                ) : null,
            },
          ]}
        />
      </div>

      {/* Preview Modal */}
      <Modal open={previewOpen} onClose={() => setPreviewOpen(false)} title="Server-Calculated Exam Fee Breakdown" widthClass="max-w-4xl">
        <div className="space-y-3">
          <div className="max-h-80 overflow-y-auto border border-gray-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-gray-100 text-gray-600">
                <tr>
                  <th className="text-left px-3 py-2">Roll No</th>
                  <th className="text-left px-3 py-2">Student</th>
                  <th className="text-left px-3 py-2">Courses</th>
                  <th className="text-left px-3 py-2">Gross (₹)</th>
                  <th className="text-left px-3 py-2">Net (₹)</th>
                  <th className="text-left px-3 py-2">Line Items</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.map((p: ExamFeePreviewRow, i: number) => (
                  <tr key={i} className="border-t border-gray-100">
                    <td className="px-3 py-1.5 font-mono">{p.rollNumber}</td>
                    <td className="px-3 py-1.5">{p.studentName}</td>
                    <td className="px-3 py-1.5">{p.courseCount}</td>
                    <td className="px-3 py-1.5 font-mono">₹{p.grossTotal}</td>
                    <td className="px-3 py-1.5 font-mono font-semibold">₹{p.netPayable}</td>
                    <td className="px-3 py-1.5 text-gray-600">{(p.lines || []).map((l: any) => l.description).join('; ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canCreate && (
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPreviewOpen(false)} className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg">
                Close
              </button>
              <button
                type="button"
                onClick={() => generateMut.mutate()}
                disabled={generateMut.isPending}
                className="px-4 py-1.5 text-xs bg-primary-600 text-white rounded-lg font-medium hover:bg-primary-700"
              >
                {generateMut.isPending ? 'Generating...' : 'Generate Invoices'}
              </button>
            </div>
          )}
        </div>
      </Modal>

      {/* Waiver Modal */}
      <Modal
        open={Boolean(waiverModal)}
        onClose={() => setWaiverModal(null)}
        title={`Apply Exam Fee Waiver — ${waiverModal?.label || ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            waiverMut.mutate();
          }}
          className="space-y-3"
        >
          <label className="flex items-center gap-2 text-xs font-medium text-gray-700">
            <input
              type="checkbox"
              checked={waiverForm.fullWaiver}
              onChange={(e) => setWaiverForm({ ...waiverForm, fullWaiver: e.target.checked })}
            />
            Full waiver of net payable (₹{waiverModal?.maxAmount ?? 0})
          </label>
          {!waiverForm.fullWaiver && (
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Waiver Amount (₹)</label>
              <input
                type="number"
                min={1}
                max={waiverModal?.maxAmount ?? 100000}
                value={waiverForm.waiverAmount}
                onChange={(e) => setWaiverForm({ ...waiverForm, waiverAmount: Number(e.target.value) })}
                className={inp}
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">Audit Reason *</label>
            <textarea
              required
              minLength={5}
              rows={3}
              value={waiverForm.reason}
              onChange={(e) => setWaiverForm({ ...waiverForm, reason: e.target.value })}
              className={inp}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setWaiverModal(null)} className="px-3 py-1.5 text-xs border border-gray-300 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={waiverMut.isPending}
              className="px-4 py-1.5 text-xs bg-teal-600 text-white rounded-lg font-medium hover:bg-teal-700"
            >
              {waiverMut.isPending ? 'Applying...' : 'Confirm Waiver'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
