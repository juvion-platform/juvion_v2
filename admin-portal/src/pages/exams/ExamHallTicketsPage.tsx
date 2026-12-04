import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ticket, FileDown, ShieldAlert, RefreshCw, CheckCircle2, QrCode, Search } from 'lucide-react';
import {
  listExamSessions,
  listSessionHallTickets,
  previewHallTicketCandidates,
  generateSessionHallTickets,
  issueSessionHallTickets,
  revokeSessionHallTicket,
  reissueSessionHallTicket,
  downloadHallTicketPdf,
  downloadBulkHallTicketsPdf,
  verifyPublicHallTicket,
} from '../../services/exams';
import Badge from '../../components/ui/Badge';
import Modal from '../../components/ui/Modal';
import DataTable from '../../components/ui/DataTable';
import Pagination from '../../components/ui/Pagination';
import { usePermission } from '../../hooks/usePermission';
import { confirmAction } from '../../stores/confirmStore';
import { toast } from '../../stores/toastStore';

const HT_BADGE: Record<string, string> = {
  draft: 'warning',
  issued: 'success',
  revoked: 'danger',
};

export default function ExamHallTicketsPage() {
  const qc = useQueryClient();
  const canCreate = usePermission('academics', 'create', 'exams');
  const canApprove = usePermission('academics', 'approve', 'exams');

  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [reasonModal, setReasonModal] = useState<{ open: boolean; mode: 'revoke' | 'reissue'; id: string; htNumber: string; reason: string }>({
    open: false,
    mode: 'revoke',
    id: '',
    htNumber: '',
    reason: '',
  });
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyToken, setVerifyToken] = useState('');
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const { data: sessData } = useQuery({ queryKey: ['exam-sessions-ht'], queryFn: () => listExamSessions({ limit: 50 }) });
  const sessions = sessData?.items || [];
  const activeSessionId = selectedSessionId || sessions[0]?._id || '';

  const { data: previewData } = useQuery({
    queryKey: ['ht-preview', activeSessionId],
    enabled: Boolean(activeSessionId),
    queryFn: () => previewHallTicketCandidates(activeSessionId),
  });

  const { data: htData, isLoading } = useQuery({
    queryKey: ['exam-hall-tickets', activeSessionId, statusFilter, page],
    enabled: Boolean(activeSessionId),
    queryFn: () => listSessionHallTickets({ examSessionId: activeSessionId, status: statusFilter || undefined, page, limit: 20 }),
  });

  const genMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => generateSessionHallTickets({ examSessionId: activeSessionId, issueImmediately: false }),
    onSuccess: (res: any) => {
      toast.success(`Generated ${res.generatedCount} draft hall ticket(s) (${res.skippedCount} skipped/already issued)`);
      qc.invalidateQueries({ queryKey: ['exam-hall-tickets'] });
      qc.invalidateQueries({ queryKey: ['ht-preview'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to generate hall tickets'),
  });

  const issueMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => issueSessionHallTickets({ examSessionId: activeSessionId }),
    onSuccess: (res: any) => {
      if (res.blockedCount > 0) {
        toast.warning(`Issued ${res.issuedCount} hall ticket(s); ${res.blockedCount} blocked by eligibility/fee evidence`);
      } else {
        toast.success(`Issued ${res.issuedCount} hall ticket(s) with QR verification tokens`);
      }
      qc.invalidateQueries({ queryKey: ['exam-hall-tickets'] });
      qc.invalidateQueries({ queryKey: ['ht-preview'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || 'Failed to issue hall tickets'),
  });

  const actionMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () =>
      reasonModal.mode === 'revoke'
        ? revokeSessionHallTicket(reasonModal.id, reasonModal.reason)
        : reissueSessionHallTicket(reasonModal.id, reasonModal.reason),
    onSuccess: () => {
      toast.success(reasonModal.mode === 'revoke' ? 'Hall ticket revoked' : 'Hall ticket reissued with updated QR token');
      setReasonModal((s) => ({ ...s, open: false }));
      qc.invalidateQueries({ queryKey: ['exam-hall-tickets'] });
    },
    onError: (e: any) => toast.error(e?.response?.data?.error || `Failed to ${reasonModal.mode} hall ticket`),
  });

  const verifyMut = useMutation({
    meta: { silent: true, silentError: true },
    mutationFn: () => verifyPublicHallTicket(verifyToken),
    onSuccess: (res) => setVerifyResult(res),
    onError: (e: any) => setVerifyResult({ valid: false, status: 'error', message: e?.response?.data?.error || 'Verification failed' }),
  });

  const extractBlobError = async (e: any, fallback: string) => {
    try {
      const data = e?.response?.data;
      if (data instanceof Blob) {
        const parsed = JSON.parse(await data.text());
        return parsed?.error || fallback;
      }
      return data?.error || fallback;
    } catch {
      return fallback;
    }
  };

  const handleDownloadPdf = async (id: string, filename: string) => {
    try {
      const blob = await downloadHallTicketPdf(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(await extractBlobError(e, 'Failed to download Hall Ticket PDF'));
    }
  };

  const handleBulkPdf = async () => {
    try {
      const blob = await downloadBulkHallTicketsPdf(activeSessionId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hall-tickets-${activeSessionId.slice(-6)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(await extractBlobError(e, 'No issued hall tickets found to export'));
    }
  };

  const columns = [
    {
      key: 'hallTicketNumber',
      label: 'Hall Ticket #',
      render: (r: any) => (
        <div>
          <span className="font-mono font-semibold text-navy">{r.hallTicketNumber}</span>
          {(r.reissueCount ?? 0) > 0 && <span className="ml-1.5 text-[10px] text-amber-700">(Reissue #{r.reissueCount})</span>}
        </div>
      ),
    },
    {
      key: 'student',
      label: 'Candidate',
      render: (r: any) => (
        <div>
          <div className="font-medium text-gray-800">{r.studentSnapshot?.name || r.studentId?.personId?.name || 'Student'}</div>
          <div className="text-[11px] text-gray-500">{r.studentSnapshot?.rollNumber || r.studentId?.rollNumber || ''}</div>
        </div>
      ),
    },
    {
      key: 'courses',
      label: 'Papers',
      render: (r: any) => <span className="text-xs font-medium">{r.courses?.length || 0} paper(s)</span>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r: any) => <Badge variant={(HT_BADGE[r.status] || 'default') as any}>{r.status}</Badge>,
    },
    {
      key: 'issuedAt',
      label: 'Issued',
      render: (r: any) => <span className="text-xs text-gray-500">{r.issuedAt ? new Date(r.issuedAt).toLocaleDateString('en-IN') : '—'}</span>,
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r: any) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleDownloadPdf(r._id, r.hallTicketNumber)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-gray-200 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
          >
            <FileDown size={12} /> PDF
          </button>
          {canApprove && r.status === 'issued' && (
            <button
              type="button"
              onClick={() => setReasonModal({ open: true, mode: 'revoke', id: r._id, htNumber: r.hallTicketNumber, reason: '' })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-[11px] font-medium text-red-700 hover:bg-red-50"
            >
              <ShieldAlert size={12} /> Revoke
            </button>
          )}
          {canApprove && (r.status === 'issued' || r.status === 'revoked') && (
            <button
              type="button"
              onClick={() => setReasonModal({ open: true, mode: 'reissue', id: r._id, htNumber: r.hallTicketNumber, reason: '' })}
              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-200 text-[11px] font-medium text-amber-800 hover:bg-amber-50"
            >
              <RefreshCw size={12} /> Reissue
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy flex items-center gap-2">
            <Ticket size={22} className="text-primary-600" />
            Hall Tickets & QR Verification
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Preview eligible candidates, issue collision-free session admit cards with signed verification QR, revoke or reissue cleanly.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setVerifyResult(null);
            setVerifyOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 bg-white text-xs font-medium text-gray-700 hover:bg-gray-50"
        >
          <QrCode size={14} /> Verify QR Token
        </button>
      </div>

      {/* Readiness & Controls */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <label className="block text-xs font-medium text-gray-600 mb-1">Examination Session</label>
            <select
              aria-label="Examination Session"
              value={activeSessionId}
              onChange={(e) => {
                setSelectedSessionId(e.target.value);
                setPage(1);
              }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            >
              {sessions.map((s: any) => <option key={s._id} value={s._id}>{s.code} — {s.name}</option>)}
            </select>
          </div>
          <div className="w-40">
            <label className="block text-xs font-medium text-gray-600 mb-1">Ticket Status</label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            >
              <option value="">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="issued">Issued</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>

          {canCreate && activeSessionId && (
            <button
              type="button"
              disabled={genMut.isPending}
              onClick={() => genMut.mutate()}
              className="px-3.5 py-2 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700"
            >
              {genMut.isPending ? 'Generating...' : 'Generate Drafts'}
            </button>
          )}
          {canApprove && activeSessionId && (
            <button
              type="button"
              disabled={issueMut.isPending}
              onClick={async () => {
                const { confirmed } = await confirmAction({
                  title: 'Issue Draft Hall Tickets',
                  message: 'Live eligibility and fee evidence will be re-verified before minting immutable Hall Ticket snapshots.',
                  confirmLabel: 'Issue Now',
                });
                if (confirmed) issueMut.mutate();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              <CheckCircle2 size={14} /> Issue Drafts
            </button>
          )}
          {activeSessionId && (
            <button
              type="button"
              onClick={handleBulkPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-300 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              <FileDown size={14} /> Bulk Issued PDF
            </button>
          )}
        </div>

        {previewData && (
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-gray-100 text-xs">
            <span className="text-emerald-700 font-medium">Ready Eligible: {previewData.readyCount} student(s)</span>
            <span className="text-amber-700 font-medium">Blocked: {previewData.blockedCount} student(s)</span>
            {previewData.blocked?.slice(0, 3).map((b: any) => (
              <span key={b.studentId} className="text-[11px] text-gray-500">
                [{b.rollNumber}: {b.reasons?.join(', ')}]
              </span>
            ))}
          </div>
        )}
      </div>

      <DataTable
        columns={columns}
        data={htData?.items || []}
        loading={isLoading}
        emptyMessage="No hall tickets found for this session"
      />
      {htData?.pages > 1 && (
        <Pagination page={page} pages={htData.pages} total={htData.total} limit={20} onPageChange={setPage} />
      )}

      <Modal
        open={reasonModal.open}
        onClose={() => setReasonModal((s) => ({ ...s, open: false }))}
        title={reasonModal.mode === 'revoke' ? `Revoke Hall Ticket ${reasonModal.htNumber}` : `Reissue Hall Ticket ${reasonModal.htNumber}`}
      >
        <div className="space-y-3 text-sm">
          <p className="text-xs text-gray-600">
            {reasonModal.mode === 'revoke'
              ? 'Revoking immediately invalidates the printed QR verification token and marks the admit card revoked.'
              : 'Reissuing allocates a new collision-free Hall Ticket number, invalidates all previous QR tokens, and re-checks live eligibility.'}
          </p>
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">Audit Reason *</label>
            <textarea
              rows={3}
              value={reasonModal.reason}
              onChange={(e) => setReasonModal((s) => ({ ...s, reason: e.target.value }))}
              className="w-full border rounded-lg px-3 py-2 text-sm"
              placeholder="Provide detailed justification"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReasonModal((s) => ({ ...s, open: false }))} className="px-3 py-1.5 rounded-lg border text-xs">Cancel</button>
            <button
              type="button"
              disabled={actionMut.isPending || reasonModal.reason.trim().length < 3}
              onClick={() => actionMut.mutate()}
              className={`px-3 py-1.5 rounded-lg text-white text-xs font-semibold disabled:opacity-50 ${reasonModal.mode === 'revoke' ? 'bg-red-600' : 'bg-amber-600'}`}
            >
              Confirm {reasonModal.mode === 'revoke' ? 'Revoke' : 'Reissue'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={verifyOpen} onClose={() => setVerifyOpen(false)} title="Public QR Token Verifier">
        <div className="space-y-3 text-sm">
          <div className="flex gap-2">
            <input
              value={verifyToken}
              onChange={(e) => setVerifyToken(e.target.value)}
              placeholder="Paste opaque Hall Ticket verification token"
              className="flex-1 border rounded-lg px-3 py-1.5 text-sm font-mono"
            />
            <button
              type="button"
              disabled={verifyMut.isPending || verifyToken.trim().length < 8}
              onClick={() => verifyMut.mutate()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-navy text-white text-xs font-medium"
            >
              <Search size={14} /> Check
            </button>
          </div>
          {verifyResult && (
            <div className={`p-3 rounded-lg border text-xs space-y-1 ${verifyResult.valid ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
              <div className="font-semibold">
                {verifyResult.valid ? 'VALID ISSUED ADMIT CARD' : `INVALID / ${String(verifyResult.status || '').toUpperCase()}`}
              </div>
              {verifyResult.hallTicketNumber && <div>Hall Ticket: <span className="font-mono">{verifyResult.hallTicketNumber}</span></div>}
              {verifyResult.sessionCode && <div>Session: {verifyResult.sessionCode} ({verifyResult.examType})</div>}
              {verifyResult.maskedStudentCode && <div>Candidate Roll: {verifyResult.maskedStudentCode} · Papers: {verifyResult.courseCount}</div>}
              {verifyResult.message && <div>{verifyResult.message}</div>}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
