import multer from 'multer';
import { Request, Response, NextFunction } from 'express';
import { AuthRequest } from '../../middleware/authenticate';
import { AppError } from '../../middleware/errorHandler';
import { assertStudentVisible } from './result-visibility';
import * as notifSvc from './exam-notification-service';
import * as regSvc from './exam-registration-service';
import * as eligSvc from './exam-eligibility-service';
import * as feeSvc from './exam-fee-service';
import * as ttSvc from './exam-timetable-service';
import * as seatSvc from './exam-seating-service';
import * as invSvc from './exam-invigilation-service';
import * as htSvc from './exam-hall-ticket-service';
import * as opsSvc from './exam-operations-service';
import * as qpSvc from './exam-question-paper-service';
import * as evalSvc from './exam-evaluation-service';
import * as resultsSvc from './exam-results-service';
import { QP_MAX_BYTES } from '../../shared/storage/exam-storage';

const safeDownloadFilename = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_');

const actorOf = (req: AuthRequest) => ({
  userId: req.user?.id,
  userName: req.user?.name || 'System',
  role: req.user?.role,
});

const isStrictConfidentialStaff = (req: AuthRequest) =>
  ['super_admin', 'admin', 'principal'].includes(req.user?.role ?? '') || req.user?.personaType === 'ST-EXAM';

export const qpFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: QP_MAX_BYTES },
});

export const marksSpreadsheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

export function examUploadMulterError(err: unknown, _req: Request, _res: Response, next: NextFunction) {
  if (err instanceof multer.MulterError) {
    return next(new AppError(400, err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds maximum allowed size' : err.message));
  }
  return next(err);
}

// ─── Notifications ─────────────────────────────────────────

export async function listExamNotificationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, status, category, page, limit } = req.query as Record<string, string | undefined>;
    res.json(
      await notifSvc.listExamNotifications(
        req.collegeId!,
        {
          examSessionId,
          status,
          category,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
        },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function createExamNotificationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await notifSvc.createExamNotificationDraft(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function updateExamNotificationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await notifSvc.updateExamNotificationDraft(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function approveExamNotificationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await notifSvc.approveExamNotification(
        req.collegeId!,
        req.params.id as string,
        req.body?.reason,
        actorOf(req),
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function publishExamNotificationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const caller = {
      id: req.user!.id,
      role: req.user!.role,
      personaType: req.user!.personaType,
      personas: req.user!.personas,
      name: req.user?.name || 'System',
    };
    res.json(
      await notifSvc.publishExamNotificationToJuvi(
        req.collegeId!,
        req.params.id as string,
        caller,
        { office: req.body?.office, reason: req.body?.reason },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

// ─── Session-Aware Registrations ───────────────────────────

export async function listSessionRegistrationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, studentId, courseId, status, eligibilityStatus, page, limit } = req.query as Record<
      string,
      string | undefined
    >;
    res.json(
      await regSvc.listSessionRegistrations(
        req.collegeId!,
        {
          examSessionId,
          studentId,
          courseId,
          status,
          eligibilityStatus,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
        },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function previewExamRegistrationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await regSvc.previewExamRegistrations(req.collegeId!, req.body, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function commitExamRegistrationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await regSvc.commitExamRegistrations(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function transitionSessionRegistrationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await regSvc.transitionSessionRegistration(
        req.collegeId!,
        req.params.id as string,
        req.body,
        actorOf(req),
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function getStudentAttemptHistoryCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await regSvc.getStudentAttemptHistory(req.collegeId!, req.params.studentId as string, req.authScope));
  } catch (e) {
    next(e);
  }
}

// ─── Eligibility & Condonation ─────────────────────────────

export async function verifySessionEligibilityCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await eligSvc.verifySessionEligibility(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function grantRegistrationExceptionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await eligSvc.grantRegistrationException(
        req.collegeId!,
        req.params.registrationId as string,
        req.body.reason,
        actorOf(req),
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function submitSessionCondonationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await eligSvc.submitSessionCondonation(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reviewSessionCondonationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await eligSvc.reviewSessionCondonation(
        req.collegeId!,
        req.params.id as string,
        req.body.decision,
        req.body.reviewRemarks,
        actorOf(req),
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

// ─── Server-Calculated Exam Fees ───────────────────────────

export async function previewSessionExamFeesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await feeSvc.previewSessionExamFees(req.collegeId!, req.body, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function generateBulkSessionExamFeesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await feeSvc.generateBulkSessionExamFees(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reconcileSessionPaymentsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await feeSvc.reconcileSessionPayments(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function applySessionFeeWaiverCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    await assertStudentVisible(req.collegeId!, String(req.body?.studentId ?? ''), req.authScope);
    res.json(await feeSvc.applySessionFeeWaiver(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function getSessionOutstandingFeeReportCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    res.json(await feeSvc.getSessionOutstandingFeeReport(req.collegeId!, examSessionId, req.authScope));
  } catch (e) {
    next(e);
  }
}

// ─── Examination Timetable ─────────────────────────────────

export async function listSessionTimetablesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, status } = req.query as Record<string, string | undefined>;
    res.json(await ttSvc.listSessionTimetables(req.collegeId!, { examSessionId, status }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function createTimetableDraftCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await ttSvc.createTimetableDraft(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function autoGenerateTimetableDraftsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await ttSvc.autoGenerateTimetableDrafts(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function approveTimetableScheduleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await ttSvc.approveTimetableSchedule(req.collegeId!, req.params.id as string, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function publishTimetableScheduleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await ttSvc.publishTimetableSchedule(req.collegeId!, req.params.id as string, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function revisePublishedTimetableCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await ttSvc.revisePublishedTimetable(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function cancelTimetableScheduleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await ttSvc.cancelTimetableSchedule(
        req.collegeId!,
        req.params.id as string,
        req.body.reason,
        actorOf(req),
        req.authScope,
        req.body.notifyStudents ?? true,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function exportSessionTimetablePdfCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    const { buffer, filename } = await ttSvc.exportSessionTimetablePdf(req.collegeId!, examSessionId, req.authScope);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(buffer);
  } catch (e) {
    next(e);
  }
}

export async function exportSessionTimetableCsvCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    const { csv, filename } = await ttSvc.exportSessionTimetableCsv(req.collegeId!, examSessionId, req.authScope);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(csv);
  } catch (e) {
    next(e);
  }
}

// ─── Phase 3: Centres & Seating Plans ────────────────────────────────

export async function listSessionCentresCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    res.json(await seatSvc.listSessionCentres(req.collegeId!, examSessionId, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function allocateSessionCentresCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await seatSvc.allocateSessionCentres(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function releaseSessionCentreCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await seatSvc.releaseSessionCentre(req.collegeId!, req.params.id as string, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listSessionSeatingPlansCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, examScheduleId } = req.query as Record<string, string | undefined>;
    res.json(await seatSvc.listSessionSeatingPlans(req.collegeId!, { examSessionId, examScheduleId }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function generateSessionSeatingPlanCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await seatSvc.generateSessionSeatingPlan(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function swapSeatingAssignmentsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await seatSvc.swapSeatingAssignments(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function finalizeSeatingPlanCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await seatSvc.finalizeSeatingPlan(req.collegeId!, req.params.id as string, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function exportSeatingPlanPdfCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examScheduleId = String(req.query.examScheduleId ?? '');
    if (!examScheduleId) throw new AppError(400, 'examScheduleId query parameter is required');
    const { buffer, filename } = await seatSvc.exportSeatingPlanPdf(req.collegeId!, examScheduleId, req.authScope);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(buffer);
  } catch (e) {
    next(e);
  }
}

export async function exportSeatingPlanCsvCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examScheduleId = String(req.query.examScheduleId ?? '');
    if (!examScheduleId) throw new AppError(400, 'examScheduleId query parameter is required');
    const { csv, filename } = await seatSvc.exportSeatingPlanCsv(req.collegeId!, examScheduleId, req.authScope);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(csv);
  } catch (e) {
    next(e);
  }
}

// ─── Phase 3: Invigilation & Faculty Duties ──────────────────────────

export async function listSessionInvigilationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, examScheduleId } = req.query as Record<string, string | undefined>;
    res.json(await invSvc.listSessionInvigilation(req.collegeId!, { examSessionId, examScheduleId }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function generateSessionInvigilationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await invSvc.generateSessionInvigilation(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function assignOrReplaceDutyCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await invSvc.assignOrReplaceDuty(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function publishInvigilationRosterCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await invSvc.publishInvigilationRoster(req.collegeId!, req.params.id as string, req.body ?? {}, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listMyFacultyDutiesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await invSvc.listMyFacultyDuties(req.collegeId!, req.user!.id));
  } catch (e) {
    next(e);
  }
}

// ─── Phase 3: Hall Tickets & Public Verification ─────────────────────

export async function listSessionHallTicketsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, status, studentId, page, limit } = req.query as Record<string, string | undefined>;
    res.json(
      await htSvc.listSessionHallTickets(
        req.collegeId!,
        {
          examSessionId,
          status,
          studentId,
          page: page ? Number(page) : undefined,
          limit: limit ? Number(limit) : undefined,
        },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function previewHallTicketCandidatesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    res.json(await htSvc.previewHallTicketCandidates(req.collegeId!, examSessionId, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function generateSessionHallTicketsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const canApprove = ['super_admin', 'admin', 'principal'].includes(req.user?.role ?? '');
    res.status(201).json(await htSvc.generateSessionHallTickets(req.collegeId!, req.body, actorOf(req), req.authScope, canApprove));
  } catch (e) {
    next(e);
  }
}

export async function issueSessionHallTicketsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await htSvc.issueSessionHallTickets(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function revokeSessionHallTicketCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await htSvc.revokeSessionHallTicket(req.collegeId!, req.params.id as string, req.body.reason, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reissueSessionHallTicketCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await htSvc.reissueSessionHallTicket(req.collegeId!, req.params.id as string, req.body.reason, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function exportHallTicketPdfCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { buffer, filename } = await htSvc.exportHallTicketPdf(req.collegeId!, req.params.id as string, req.authScope);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(buffer);
  } catch (e) {
    next(e);
  }
}

export async function exportBulkHallTicketsPdfCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examSessionId = String(req.query.examSessionId ?? '');
    if (!examSessionId) throw new AppError(400, 'examSessionId query parameter is required');
    const { buffer, filename } = await htSvc.exportBulkHallTicketsPdf(req.collegeId!, examSessionId, req.authScope);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(filename)}"`);
    res.send(buffer);
  } catch (e) {
    next(e);
  }
}

export async function publicVerifyHallTicketCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await htSvc.verifyPublicHallTicket(String(req.params.token ?? '')));
  } catch (e) {
    next(e);
  }
}

// ─── Phase 3: Exam-Day Attendance, Incidents, Booklets, Accommodations ─

export async function getScheduleAttendanceRosterCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const examScheduleId = String(req.query.examScheduleId ?? '');
    if (!examScheduleId) throw new AppError(400, 'examScheduleId query parameter is required');
    res.json(await opsSvc.getScheduleAttendanceRoster(req.collegeId!, examScheduleId, req.user?.id, req.authScope, req.user?.role));
  } catch (e) {
    next(e);
  }
}

export async function saveExamAttendanceDraftCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.saveExamAttendanceDraft(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function finalizeExamAttendanceCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.finalizeExamAttendance(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function correctExamAttendanceCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.correctExamAttendance(req.collegeId!, req.params.scheduleId as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listExamIncidentsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, status } = req.query as Record<string, string | undefined>;
    res.json(await opsSvc.listExamIncidents(req.collegeId!, { examSessionId, status }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reportExamIncidentCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await opsSvc.reportExamIncident(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reviewExamIncidentCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.reviewExamIncident(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listExamBookletsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, examScheduleId } = req.query as Record<string, string | undefined>;
    res.json(await opsSvc.listExamBooklets(req.collegeId!, { examSessionId, examScheduleId }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function issueBookletBundleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await opsSvc.issueBookletBundle(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function recordBookletUsageCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.recordBookletUsage(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function reconcileBookletBundleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.reconcileBookletBundle(req.collegeId!, req.params.id as string, req.body?.reconciliationNotes, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listExamAccommodationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, status } = req.query as Record<string, string | undefined>;
    res.json(await opsSvc.listExamAccommodations(req.collegeId!, { examSessionId, status }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function upsertExamAccommodationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await opsSvc.upsertExamAccommodation(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function decideExamAccommodationCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await opsSvc.decideExamAccommodation(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

// ─── Phase 4: Confidential Question Papers ────────────────────────────

const reqMetaOf = (req: AuthRequest) => ({
  ip: req.ip,
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined,
});

export async function listQuestionPapersCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, courseId, status } = req.query as Record<string, string | undefined>;
    res.json(await qpSvc.listQuestionPapers(req.collegeId!, { examSessionId, courseId, status }));
  } catch (e) {
    next(e);
  }
}

export async function listMyQuestionPapersCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await qpSvc.listMyAssignedQuestionPapers(req.collegeId!, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function createQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await qpSvc.createQuestionPaperAssignment(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function uploadQuestionPaperBinaryCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new AppError(400, 'Question paper file (field "file") is required');
    res.json(
      await qpSvc.uploadQuestionPaperBinary(
        req.collegeId!,
        req.params.id as string,
        req.file,
        actorOf(req),
        isStrictConfidentialStaff(req),
        reqMetaOf(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function submitQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await qpSvc.submitQuestionPaper(
        req.collegeId!,
        req.params.id as string,
        req.body?.remarks,
        actorOf(req),
        isStrictConfidentialStaff(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function scrutinizeQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await qpSvc.scrutinizeQuestionPaper(
        req.collegeId!,
        req.params.id as string,
        req.body.decision,
        req.body.remarks,
        actorOf(req),
        isStrictConfidentialStaff(req),
        reqMetaOf(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function moderateQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await qpSvc.moderateQuestionPaper(
        req.collegeId!,
        req.params.id as string,
        req.body.remarks,
        actorOf(req),
        reqMetaOf(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function approveQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await qpSvc.approveQuestionPaper(
        req.collegeId!,
        req.params.id as string,
        req.body?.remarks,
        actorOf(req),
        reqMetaOf(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function releaseQuestionPaperCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await qpSvc.releaseQuestionPaper(
        req.collegeId!,
        req.params.id as string,
        req.body ?? {},
        actorOf(req),
        reqMetaOf(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function downloadQuestionPaperBinaryCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const file = await qpSvc.downloadQuestionPaperBinary(
      req.collegeId!,
      req.params.id as string,
      actorOf(req),
      isStrictConfidentialStaff(req),
      reqMetaOf(req),
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadFilename(file.fileName)}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  } catch (e) {
    next(e);
  }
}

export async function getQuestionPaperAuditLogsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await qpSvc.getQuestionPaperAuditLogs(req.collegeId!, req.params.id as string));
  } catch (e) {
    next(e);
  }
}

// ─── Phase 4: Anonymous Scripts, Evaluator Bundles & Marks ────────────

export async function generateAnonymousScriptsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await evalSvc.generateAnonymousScriptsForSession(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function listExamScriptsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, courseId, evaluationStatus, assignedEvaluatorId } = req.query as Record<string, string | undefined>;
    res.json(await evalSvc.listExamScripts(req.collegeId!, { examSessionId, courseId, evaluationStatus, assignedEvaluatorId }));
  } catch (e) {
    next(e);
  }
}

export async function listEvaluatorAllocationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, courseId, evaluatorId } = req.query as Record<string, string | undefined>;
    res.json(await evalSvc.listEvaluatorAllocations(req.collegeId!, { examSessionId, courseId, evaluatorId }));
  } catch (e) {
    next(e);
  }
}

export async function allocateEvaluatorBundleCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await evalSvc.allocateEvaluatorBundle(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function listMyEvaluatorAllocationsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await evalSvc.listMyEvaluatorAllocations(req.collegeId!, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function listMyMaskedScriptsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, courseId, bundleCode } = req.query as Record<string, string | undefined>;
    res.json(await evalSvc.listMyMaskedScripts(req.collegeId!, actorOf(req), { examSessionId, courseId, bundleCode }));
  } catch (e) {
    next(e);
  }
}

export async function enterMarksBatchCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await evalSvc.enterMarksBatch(
        req.collegeId!,
        req.body,
        actorOf(req),
        isStrictConfidentialStaff(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function previewMarksSpreadsheetCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new AppError(400, 'Marks spreadsheet file (.csv or .xlsx) is required');
    const examSessionId = String(req.body?.examSessionId ?? req.query?.examSessionId ?? '');
    const courseId = String(req.body?.courseId ?? req.query?.courseId ?? '');
    if (!examSessionId || !courseId) throw new AppError(400, 'examSessionId and courseId are required');
    res.json(
      await evalSvc.previewMarksSpreadsheet(
        req.collegeId!,
        req.file,
        { examSessionId, courseId },
        actorOf(req),
        isStrictConfidentialStaff(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function commitMarksSpreadsheetCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) throw new AppError(400, 'Marks spreadsheet file (.csv or .xlsx) is required');
    const examSessionId = String(req.body?.examSessionId ?? req.query?.examSessionId ?? '');
    const courseId = String(req.body?.courseId ?? req.query?.courseId ?? '');
    if (!examSessionId || !courseId) throw new AppError(400, 'examSessionId and courseId are required');
    res.json(
      await evalSvc.commitMarksSpreadsheet(
        req.collegeId!,
        req.file,
        { examSessionId, courseId },
        actorOf(req),
        isStrictConfidentialStaff(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function verifyMarksBatchCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await evalSvc.verifyMarksBatch(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function moderateMarksBatchCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await evalSvc.moderateMarksBatch(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function lockCourseSessionMarksCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await evalSvc.lockCourseSessionMarks(req.collegeId!, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function unlockOrCorrectLockedMarkCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await evalSvc.unlockOrCorrectLockedMark(req.collegeId!, req.params.id as string, req.body, actorOf(req)));
  } catch (e) {
    next(e);
  }
}

export async function listSessionExternalMarksCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { examSessionId, courseId, verificationStatus } = req.query as Record<string, string | undefined>;
    res.json(await evalSvc.listSessionExternalMarks(req.collegeId!, { examSessionId, courseId, verificationStatus }));
  } catch (e) {
    next(e);
  }
}

// ═══ Phase 5: Results Management, Approval Hierarchy & Versioning ═══

export async function listSessionResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = ((req as any).validatedQuery ?? req.query) as Record<string, string | number | undefined>;
    res.json(
      await resultsSvc.listSessionResults(
        req.collegeId!,
        {
          examSessionId: q.examSessionId as string | undefined,
          semesterId: q.semesterId as string | undefined,
          status: q.status as string | undefined,
          studentId: q.studentId as string | undefined,
          page: q.page !== undefined ? Number(q.page) : undefined,
          limit: q.limit !== undefined ? Number(q.limit) : undefined,
        },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function getSessionResultAnalyticsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = ((req as any).validatedQuery ?? req.query) as { examSessionId: string; semesterId?: string };
    res.json(await resultsSvc.getSessionResultAnalytics(req.collegeId!, q.examSessionId, { semesterId: q.semesterId }, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function listResultVersionsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.listResultVersions(req.collegeId!, req.params.id as string, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function previewSessionResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.previewSessionResults(req.collegeId!, req.body, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function computeSessionResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await resultsSvc.computeSessionResults(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function deptVerifyResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.deptVerifyResults(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function boardReviewResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.boardReviewResults(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function approveSessionResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.approveSessionResults(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function publishSessionResultsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await resultsSvc.publishSessionResults(req.collegeId!, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function correctPublishedResultCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await resultsSvc.correctPublishedResult(req.collegeId!, req.params.id as string, req.body, actorOf(req), req.authScope));
  } catch (e) {
    next(e);
  }
}
