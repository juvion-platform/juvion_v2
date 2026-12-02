import { Response, NextFunction } from 'express';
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

const safeDownloadFilename = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '_');

const actorOf = (req: AuthRequest) => ({
  userId: req.user?.id,
  userName: req.user?.name || 'System',
  role: req.user?.role,
});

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
