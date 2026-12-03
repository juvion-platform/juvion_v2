import { Router, Request, Response, NextFunction } from 'express';
import { authenticate, AuthRequest } from '../../middleware/authenticate';
import { authorize, tagRbac } from '../../middleware/authorize';
import { validate } from '../../middleware/validate';
import * as ctrl from './controller';
import * as examCfg from './exam-config-controller';
import * as examSess from './exam-session-controller';
import * as examPol from './exam-policy-controller';
import * as examDash from './exam-dashboard-controller';
import * as examWorkflow from './exam-workflow-controller';
import * as classExc from './class-exception-controller';
import {
  createRegulationSchema, updateRegulationSchema,
  createProgrammeSchema, updateProgrammeSchema,
  createDepartmentSchema, updateDepartmentSchema,
  createBranchSchema, updateBranchSchema,
  createBatchSchema, updateBatchSchema,
  createSectionSchema, updateSectionSchema,
  createAcademicYearSchema, updateAcademicYearSchema,
  createSemesterSchema, updateSemesterSchema,
  createCourseSchema, updateCourseSchema,
  createCurriculumMapSchema, updateCurriculumMapSchema,
  createCourseOfferingSchema, updateCourseOfferingSchema,
  createEnrollmentSchema, updateEnrollmentSchema,
  createAcademicCalendarSchema, updateAcademicCalendarSchema,
  createTimetableSchema, updateTimetableSchema,
  createTimetableSlotSchema, updateTimetableSlotSchema,
  createAttendanceSessionSchema, updateAttendanceSessionSchema,
  createAttendanceRecordSchema, updateAttendanceRecordSchema,
  createInternalAssessmentSchema, updateInternalAssessmentSchema,
  createInternalMarkSchema, updateInternalMarkSchema,
  createExamRegistrationSchema, updateExamRegistrationSchema,
  createExamScheduleSchema, updateExamScheduleSchema,
  createExternalMarkSchema, updateExternalMarkSchema,
  createGradeCardSchema, updateGradeCardSchema,
  createSemesterResultSchema, updateSemesterResultSchema,
  createCourseOutcomeSchema, updateCourseOutcomeSchema,
  createProgramOutcomeSchema, updateProgramOutcomeSchema,
  createElectiveAllocationSchema, updateElectiveAllocationSchema,
  createLessonPlanSchema, updateLessonPlanSchema,
  createCourseFeedbackSchema,
  instantiateCurriculumSchema,
  formSectionsSchema,
  createLabBatchesSchema,
  assignFacultySchema,
  applySubstitutionSchema,
  optimizeElectiveAllocationsSchema,
  finalizeElectiveAllocationsSchema,
  refreshAttendanceSummarySchema,
  submitCondonationRequestSchema,
  reviewCondonationRequestSchema,
  computeCIESchema,
  createAssignmentSchema, updateAssignmentSchema,
  createSubmissionSchema, gradeSubmissionSchema,
  createQuizSchema, updateQuizSchema,
  submitQuizAttemptSchema,
  checkBulkEligibilitySchema,
  generateExamFeeInvoiceSchema,
  createSeatingPlanSchema_w02,
  updateSeatingPlanSchema,
  createInvigilationRosterSchema,
  updateInvigilationRosterSchema,
  generateHallTicketsSchema,
  bulkEnterExternalMarksSchema,
  validateExternalMarksSchema,
  computeGradesSchema,
  computeSemesterResultsSchema,
  transitionResultStatusSchema,
  submitRevaluationRequestSchema,
  processRevaluationRequestSchema,
  updateBacklogSchema_w02,
  scheduleSupplementaryExamsSchema,
  clearBacklogSchema,
  determinePromotionsSchema,
  updatePromotionDecisionSchema_w02,
  computeCOAttainmentSchema,
  computePOAttainmentSchema,
  computeProgrammeHealthSchema,
  feedComplianceEvidenceSchema,
  generateRiskAlertsSchema,
  transitionStudentStatesSchema,
  appendAcademicHistorySchema,
  generateTranscriptSchema,
  dispatchAcademicNotificationsSchema,
  submitResultsToJNTUSchema,
  optimizeElectivesSchema,
  resolveCondonationSchema,
  bulkExternalMarksSchema,
  computeResultsSchema,
  publishResultsSchema,
  promoteStudentsSchema,
  registerBacklogSchema,
  generateSeatingPlanSchema,
  assignInvigilationSchema,
  aggregatePOAttainmentSchema,
  createAttainmentRunSchema,
  createClassExceptionBodySchema, classExceptionListQuerySchema, classExceptionPreviewQuerySchema,
  createExamRoomSchema, updateExamRoomSchema,
  createEvaluatorSchema, updateEvaluatorSchema,
  createGradeTemplateSchema, updateGradeTemplateSchema,
  createExamCentreTemplateSchema, updateExamCentreTemplateSchema,
  createQuestionPaperSchema, updateQuestionPaperSchema,
  createSignatureTypeSchema, updateSignatureTypeSchema,
  createMoocSubjectSchema, updateMoocSubjectSchema,
  createExamSessionSchema, updateExamSessionSchema, transitionExamSessionSchema,
  createExamPolicySchema, updateExamPolicyVersionSchema, createExamPolicyVersionSchema,
  examDashboardQuerySchema,
} from './validation';
import {
  createExamNotificationSchema, updateExamNotificationSchema, notifyTransitionSchema,
  previewExamRegistrationSchema, commitExamRegistrationSchema, transitionRegistrationStatusSchema,
  evaluateSessionEligibilitySchema, grantEligibilityExceptionSchema,
  submitSessionCondonationSchema, reviewSessionCondonationSchema,
  examFeeScopeSchema, examFeeWaiverSchema,
  createTimetableDraftSchema, autoGenerateTimetableSchema, reviseTimetableSchema, cancelTimetableSchema,
  allocateSessionCentresSchema, generateSeatingSchema, swapSeatsSchema,
  generateInvigilationSchema, assignOrReplaceDutySchema, publishInvigilationSchema,
  generateHallTicketsPhase3Schema, issueHallTicketsSchema, hallTicketReasonSchema,
  saveAttendanceSchema, finalizeAttendanceSchema, correctAttendanceSchema,
  reportIncidentSchema, reviewIncidentSchema,
  issueBookletBundleSchema, recordBookletUsageSchema, reconcileBookletSchema,
  createAccommodationSchema, decideAccommodationSchema,
  createQuestionPaperVaultSchema, qpRemarksSchema, scrutinizeQuestionPaperSchema,
  moderateQuestionPaperSchema, releaseQuestionPaperSchema,
  generateScriptsSchema, allocateEvaluatorBundleSchema,
  enterMarksBatchSchema, verifyMarksBatchSchema, moderateMarksBatchSchema,
  lockCourseMarksSchema, unlockOrCorrectMarkSchema,
  listQuestionPapersQuerySchema, listScriptsQuerySchema, listAllocationsQuerySchema,
  listMyScriptsQuerySchema, listSessionMarksQuerySchema,
  previewSessionResultsSchema, computeSessionResultsSchema, deptVerifyResultsSchema, boardReviewResultsSchema,
  approveOrPublishResultsSchema, correctPublishedResultSchema,
  listSessionResultsQuerySchema, resultAnalyticsQuerySchema,
} from './exam-workflow-validation';

const router = Router();
router.use(authenticate);

/**
 * 012 — submitting results for board review is ordinary `update` work on
 * `results`; moving them to `approved` or `published` needs `approve`, which
 * only the approval authority holds (principal; admin with an audited reason).
 * Any other target falls to `update` and is then refused by the schema's enum.
 */
const approveResults = authorize('academics', 'approve', { subDomain: 'results' });
const submitResults = authorize('academics', 'update', { subDomain: 'results' });
const authorizeResultTransition = tagRbac(
  (req: Request, res: Response, next: NextFunction) => {
    const target = (req.body as { targetStatus?: unknown } | undefined)?.targetStatus;
    return (target === 'approved' || target === 'published' ? approveResults : submitResults)(req as AuthRequest, res, next);
  },
  { module: 'academics', action: 'update', subDomain: 'results', dynamic: true },
);

/** 012 — staff directories (evaluators' contacts, honoraria): never for students or parents. */
const staffOnly = (req: Request, res: Response, next: NextFunction) =>
  (req as AuthRequest).authScope?.selfOnly ? res.status(403).json({ error: 'Access denied' }) : next();

const approveExam = authorize('academics', 'approve', { subDomain: 'exams' });
const createExam = authorize('academics', 'create', { subDomain: 'exams' });
const updateExam = authorize('academics', 'update', { subDomain: 'exams' });
const updateExamAttendanceSubdomain = authorize('academics', 'update', { subDomain: 'attendance' });
const examBranchConfidentialOnly = (req: Request, res: Response, next: NextFunction) => {
  const r = req as AuthRequest;
  const role = r.user?.role;
  const pt = r.user?.personaType;
  const allowed = ['super_admin', 'admin', 'principal', 'hod'].includes(role ?? '') || pt === 'ST-EXAM';
  if (!allowed || r.authScope?.selfOnly) return res.status(403).json({ error: 'Access denied' });
  return next();
};
const examBranchOrSelf = (req: Request, res: Response, next: NextFunction) => {
  const r = req as AuthRequest;
  if (r.authScope?.selfOnly) return next();
  return examBranchConfidentialOnly(req, res, next);
};
const examBranchOrFaculty = (req: Request, res: Response, next: NextFunction) => {
  const r = req as AuthRequest;
  if (r.user?.role === 'faculty') return next();
  return examBranchConfidentialOnly(req, res, next);
};
const strictExamBranchOnly = (req: Request, res: Response, next: NextFunction) => {
  const r = req as AuthRequest;
  const role = r.user?.role;
  const pt = r.user?.personaType;
  const allowed = ['super_admin', 'admin', 'principal'].includes(role ?? '') || pt === 'ST-EXAM';
  if (!allowed || r.authScope?.selfOnly) return res.status(403).json({ error: 'Access denied' });
  return next();
};
const strictExamBranchOrFaculty = (req: Request, res: Response, next: NextFunction) => {
  const r = req as AuthRequest;
  if (r.user?.role === 'faculty') return next();
  return strictExamBranchOnly(req, res, next);
};
const updateEvaluation = authorize('academics', 'update', { subDomain: 'evaluation' });
const updateMarksSubdomain = authorize('academics', 'update', { subDomain: 'marks' });
const authorizeEvalOrMarksWrite = tagRbac(
  async (req: Request, res: Response, next: NextFunction) => {
    let passed = false;
    const probeRes = { status: () => probeRes, json: () => probeRes } as unknown as Response;
    await updateEvaluation(req as AuthRequest, probeRes, (err?: unknown) => {
      if (err) return next(err);
      passed = true;
      return next();
    });
    if (!passed && !res.headersSent) {
      return updateMarksSubdomain(req as AuthRequest, res, next);
    }
  },
  { module: 'academics', action: 'update', subDomain: 'evaluation', dynamic: true },
);
const authorizeHallTicketGenerate = tagRbac(
  (req: Request, res: Response, next: NextFunction) =>
    (req.body?.issueImmediately ? approveExam : createExam)(req as AuthRequest, res, next),
  { module: 'academics', action: 'create', subDomain: 'exams', dynamic: true },
);
const authorizeExamAttendanceWrite = tagRbac(
  async (req: Request, res: Response, next: NextFunction) => {
    let passed = false;
    const probeRes = { status: () => probeRes, json: () => probeRes } as unknown as Response;
    await updateExam(req as AuthRequest, probeRes, (err?: unknown) => {
      if (err) return next(err);
      passed = true;
      return next();
    });
    if (!passed && !res.headersSent) {
      return updateExamAttendanceSubdomain(req as AuthRequest, res, next);
    }
  },
  { module: 'academics', action: 'update', subDomain: 'exams', dynamic: true },
);
const authorizeRegistrationTransition = tagRbac(
  (req: Request, res: Response, next: NextFunction) =>
    (req.body?.action === 'approve' ? approveExam : updateExam)(req as AuthRequest, res, next),
  { module: 'academics', action: 'update', subDomain: 'exams', dynamic: true },
);
const authorizeExamPublish = tagRbac(
  async (req: Request, res: Response, next: NextFunction) => {
    let passed = false;
    const probeRes = { status: () => probeRes, json: () => probeRes } as unknown as Response;
    await approveExam(req as AuthRequest, probeRes, (err?: unknown) => {
      if (err) return next(err);
      passed = true;
      return next();
    });
    if (!passed && !res.headersSent) {
      return updateExam(req as AuthRequest, res, next);
    }
  },
  { module: 'academics', action: 'update', subDomain: 'exams', dynamic: true },
);

// Dashboard
router.get('/stats', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.dashboardStats);

// Regulations
router.get('/regulations', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listRegulations);
router.get('/regulations/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getRegulation);
router.post('/regulations', authorize('academics', 'create', { subDomain: 'structure' }), validate(createRegulationSchema), ctrl.createRegulation);
router.put('/regulations/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateRegulationSchema), ctrl.updateRegulation);
router.delete('/regulations/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteRegulation);

// Programmes
router.get('/programmes', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listProgrammes);
router.get('/programmes/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getProgramme);
router.post('/programmes', authorize('academics', 'create', { subDomain: 'structure' }), validate(createProgrammeSchema), ctrl.createProgramme);
router.put('/programmes/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateProgrammeSchema), ctrl.updateProgramme);
router.delete('/programmes/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteProgramme);

// Departments
router.get('/departments', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listDepartments);
router.get('/departments/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getDepartment);
router.post('/departments', authorize('academics', 'create', { subDomain: 'structure' }), validate(createDepartmentSchema), ctrl.createDepartment);
router.put('/departments/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateDepartmentSchema), ctrl.updateDepartment);
router.delete('/departments/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteDepartment);

// Branches
router.get('/branches', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listBranches);
router.get('/branches/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getBranch);
router.post('/branches', authorize('academics', 'create', { subDomain: 'structure' }), validate(createBranchSchema), ctrl.createBranch);
router.put('/branches/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateBranchSchema), ctrl.updateBranch);
router.delete('/branches/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteBranch);

// Batches
router.get('/batches', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listBatches);
router.get('/batches/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getBatch);
router.post('/batches', authorize('academics', 'create', { subDomain: 'structure' }), validate(createBatchSchema), ctrl.createBatch);
router.put('/batches/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateBatchSchema), ctrl.updateBatch);
router.delete('/batches/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteBatch);

// Sections
router.get('/sections', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listSections);
router.get('/sections/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getSection);
router.post('/sections', authorize('academics', 'create', { subDomain: 'structure' }), validate(createSectionSchema), ctrl.createSection);
router.put('/sections/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateSectionSchema), ctrl.updateSection);
router.delete('/sections/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteSection);

// Academic Years
router.get('/academic-years', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listAcademicYears);
router.get('/academic-years/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getAcademicYear);
router.post('/academic-years', authorize('academics', 'create', { subDomain: 'structure' }), validate(createAcademicYearSchema), ctrl.createAcademicYear);
router.put('/academic-years/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateAcademicYearSchema), ctrl.updateAcademicYear);
router.delete('/academic-years/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteAcademicYear);

// Semesters
router.get('/semesters', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listSemesters);
router.get('/semesters/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getSemester);
router.post('/semesters', authorize('academics', 'create', { subDomain: 'structure' }), validate(createSemesterSchema), ctrl.createSemester);
router.put('/semesters/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateSemesterSchema), ctrl.updateSemester);
router.delete('/semesters/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteSemester);

// Courses
router.get('/courses', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listCourses);
router.get('/courses/:id', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getCourse);
router.post('/courses', authorize('academics', 'create', { subDomain: 'structure' }), validate(createCourseSchema), ctrl.createCourse);
router.put('/courses/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateCourseSchema), ctrl.updateCourse);
router.delete('/courses/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteCourse);

// Curriculum Maps
router.get('/curriculum', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listCurriculumMaps);
router.post('/curriculum', authorize('academics', 'create', { subDomain: 'structure' }), validate(createCurriculumMapSchema), ctrl.createCurriculumMap);
router.put('/curriculum/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateCurriculumMapSchema), ctrl.updateCurriculumMap);
router.delete('/curriculum/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteCurriculumMap);

// Course Offerings
router.get('/offerings', authorize('academics', 'read', { subDomain: 'course-offerings' }), ctrl.listCourseOfferings);
router.get('/offerings/delivery-overview', authorize('academics', 'read', { subDomain: 'course-offerings' }), ctrl.getCourseDeliveryOverview);
// Class roster for an offering — powers the attendance grid and the
// internal-marks sheet. Declared before /offerings/:id so the extra segment
// is not swallowed by the generic id route.
router.get('/offerings/:id/roster', authorize('academics', 'read', { subDomain: 'course-offerings' }), staffOnly, ctrl.getCourseOfferingRoster);
router.get('/offerings/:id', authorize('academics', 'read', { subDomain: 'course-offerings' }), ctrl.getCourseOffering);
router.post('/offerings', authorize('academics', 'create', { subDomain: 'course-offerings' }), validate(createCourseOfferingSchema), ctrl.createCourseOffering);
router.put('/offerings/:id', authorize('academics', 'update', { subDomain: 'course-offerings' }), validate(updateCourseOfferingSchema), ctrl.updateCourseOffering);
router.delete('/offerings/:id', authorize('academics', 'delete', { subDomain: 'course-offerings' }), ctrl.deleteCourseOffering);

// Enrollments
router.get('/enrollments', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listEnrollments);
router.post('/enrollments', authorize('academics', 'create', { subDomain: 'structure' }), validate(createEnrollmentSchema), ctrl.createEnrollment);
router.put('/enrollments/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateEnrollmentSchema), ctrl.updateEnrollment);
router.delete('/enrollments/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteEnrollment);

// ═══ Phase 3: Scheduling ═══════════════════════════════════

// Academic Calendar
router.get('/academic-calendar', authorize('academics', 'read', { subDomain: 'calendar' }), ctrl.listCalendarEvents);
router.post('/academic-calendar', authorize('academics', 'create', { subDomain: 'calendar' }), validate(createAcademicCalendarSchema), ctrl.createCalendarEvent);
router.put('/academic-calendar/:id', authorize('academics', 'update', { subDomain: 'calendar' }), validate(updateAcademicCalendarSchema), ctrl.updateCalendarEvent);
router.delete('/academic-calendar/:id', authorize('academics', 'delete', { subDomain: 'calendar' }), ctrl.deleteCalendarEvent);

// Timetables
router.get('/timetables', authorize('academics', 'read', { subDomain: 'timetable' }), ctrl.listTimetables);
router.get('/timetables/:id', authorize('academics', 'read', { subDomain: 'timetable' }), ctrl.getTimetable);
router.post('/timetables', authorize('academics', 'create', { subDomain: 'timetable' }), validate(createTimetableSchema), ctrl.createTimetable);
router.put('/timetables/:id', authorize('academics', 'update', { subDomain: 'timetable' }), validate(updateTimetableSchema), ctrl.updateTimetable);
router.delete('/timetables/:id', authorize('academics', 'delete', { subDomain: 'timetable' }), ctrl.deleteTimetable);

// Timetable Slots
router.get('/timetable-slots', authorize('academics', 'read', { subDomain: 'timetable' }), ctrl.listTimetableSlots);
router.post('/timetable-slots', authorize('academics', 'create', { subDomain: 'timetable' }), validate(createTimetableSlotSchema), ctrl.createTimetableSlot);
router.put('/timetable-slots/:id', authorize('academics', 'update', { subDomain: 'timetable' }), validate(updateTimetableSlotSchema), ctrl.updateTimetableSlot);
router.delete('/timetable-slots/:id', authorize('academics', 'delete', { subDomain: 'timetable' }), ctrl.deleteTimetableSlot);

// ═══ Phase 4: Attendance ═══════════════════════════════════

// Attendance Sessions
router.get('/attendance-sessions', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.listAttendanceSessions);
router.get('/attendance-sessions/:id', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.getAttendanceSession);
router.post('/attendance-sessions', authorize('academics', 'create', { subDomain: 'attendance' }), validate(createAttendanceSessionSchema), ctrl.createAttendanceSession);
router.put('/attendance-sessions/:id', authorize('academics', 'update', { subDomain: 'attendance' }), validate(updateAttendanceSessionSchema), ctrl.updateAttendanceSession);
router.delete('/attendance-sessions/:id', authorize('academics', 'delete', { subDomain: 'attendance' }), ctrl.deleteAttendanceSession);

// Attendance Records
router.get('/attendance-records', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.listAttendanceRecords);
router.post('/attendance-records', authorize('academics', 'create', { subDomain: 'attendance' }), validate(createAttendanceRecordSchema), ctrl.createAttendanceRecord);
router.post('/attendance-records/bulk', authorize('academics', 'create', { subDomain: 'attendance' }), ctrl.bulkCreateAttendanceRecords);
router.put('/attendance-records/:id', authorize('academics', 'update', { subDomain: 'attendance' }), validate(updateAttendanceRecordSchema), ctrl.updateAttendanceRecord);
router.delete('/attendance-records/:id', authorize('academics', 'delete', { subDomain: 'attendance' }), ctrl.deleteAttendanceRecord);

// ═══ Phase 5: Internal Assessments ═════════════════════════

// Internal Assessments
router.get('/internal-assessments', authorize('academics', 'read', { subDomain: 'internal-assessments' }), ctrl.listInternalAssessments);
router.get('/internal-assessments/:id', authorize('academics', 'read', { subDomain: 'internal-assessments' }), ctrl.getInternalAssessment);
router.post('/internal-assessments', authorize('academics', 'create', { subDomain: 'internal-assessments' }), validate(createInternalAssessmentSchema), ctrl.createInternalAssessment);
router.put('/internal-assessments/:id', authorize('academics', 'update', { subDomain: 'internal-assessments' }), validate(updateInternalAssessmentSchema), ctrl.updateInternalAssessment);
router.delete('/internal-assessments/:id', authorize('academics', 'delete', { subDomain: 'internal-assessments' }), ctrl.deleteInternalAssessment);

// Internal Marks
router.get('/internal-marks', authorize('academics', 'read', { subDomain: 'marks' }), ctrl.listInternalMarks);
router.post('/internal-marks', authorize('academics', 'create', { subDomain: 'marks' }), validate(createInternalMarkSchema), ctrl.createInternalMark);
router.post('/internal-marks/bulk', authorize('academics', 'create', { subDomain: 'marks' }), ctrl.bulkCreateInternalMarks);
router.put('/internal-marks/:id', authorize('academics', 'update', { subDomain: 'marks' }), validate(updateInternalMarkSchema), ctrl.updateInternalMark);
router.delete('/internal-marks/:id', authorize('academics', 'delete', { subDomain: 'marks' }), ctrl.deleteInternalMark);

// ═══ Phase 6: Exams ════════════════════════════════════════

// Exam Registrations
router.get('/exam-registrations', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.listExamRegistrations);
router.post('/exam-registrations', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamRegistrationSchema), ctrl.createExamRegistration);
router.put('/exam-registrations/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamRegistrationSchema), ctrl.updateExamRegistration);
router.delete('/exam-registrations/:id', authorize('academics', 'delete', { subDomain: 'exams' }), ctrl.deleteExamRegistration);

// Exam Schedules
router.get('/exam-schedules', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.listExamSchedules);
router.post('/exam-schedules', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamScheduleSchema), ctrl.createExamSchedule);
router.put('/exam-schedules/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamScheduleSchema), ctrl.updateExamSchedule);
router.delete('/exam-schedules/:id', authorize('academics', 'delete', { subDomain: 'exams' }), ctrl.deleteExamSchedule);

// External Marks
router.get('/external-marks', authorize('academics', 'read', { subDomain: 'evaluation' }), ctrl.listExternalMarks);
router.post('/external-marks', authorize('academics', 'create', { subDomain: 'evaluation' }), validate(createExternalMarkSchema), ctrl.createExternalMark);
router.put('/external-marks/:id', authorize('academics', 'update', { subDomain: 'evaluation' }), validate(updateExternalMarkSchema), ctrl.updateExternalMark);
router.delete('/external-marks/:id', authorize('academics', 'delete', { subDomain: 'evaluation' }), ctrl.deleteExternalMark);

// ═══ Phase 7: Results ══════════════════════════════════════

// Grade Cards
router.get('/grade-cards', authorize('academics', 'read', { subDomain: 'results' }), ctrl.listGradeCards);
router.post('/grade-cards', authorize('academics', 'create', { subDomain: 'results' }), validate(createGradeCardSchema), ctrl.createGradeCard);
router.put('/grade-cards/:id', authorize('academics', 'update', { subDomain: 'results' }), validate(updateGradeCardSchema), ctrl.updateGradeCard);
router.delete('/grade-cards/:id', authorize('academics', 'delete', { subDomain: 'results' }), ctrl.deleteGradeCard);

// Semester Results
router.get('/semester-results', authorize('academics', 'read', { subDomain: 'results' }), ctrl.listSemesterResults);
router.post('/semester-results', authorize('academics', 'create', { subDomain: 'results' }), validate(createSemesterResultSchema), ctrl.createSemesterResult);
router.put('/semester-results/:id', authorize('academics', 'update', { subDomain: 'results' }), validate(updateSemesterResultSchema), ctrl.updateSemesterResult);
router.delete('/semester-results/:id', authorize('academics', 'delete', { subDomain: 'results' }), ctrl.deleteSemesterResult);

// ═══ Phase 8: OBE & Miscellaneous ══════════════════════════

// Course Outcomes
router.get('/course-outcomes', authorize('academics', 'read', { subDomain: 'obe' }), ctrl.listCourseOutcomes);
router.post('/course-outcomes', authorize('academics', 'create', { subDomain: 'obe' }), validate(createCourseOutcomeSchema), ctrl.createCourseOutcome);
router.put('/course-outcomes/:id', authorize('academics', 'update', { subDomain: 'obe' }), validate(updateCourseOutcomeSchema), ctrl.updateCourseOutcome);
router.delete('/course-outcomes/:id', authorize('academics', 'delete', { subDomain: 'obe' }), ctrl.deleteCourseOutcome);

// Program Outcomes
router.get('/program-outcomes', authorize('academics', 'read', { subDomain: 'obe' }), ctrl.listProgramOutcomes);
router.post('/program-outcomes', authorize('academics', 'create', { subDomain: 'obe' }), validate(createProgramOutcomeSchema), ctrl.createProgramOutcome);
router.put('/program-outcomes/:id', authorize('academics', 'update', { subDomain: 'obe' }), validate(updateProgramOutcomeSchema), ctrl.updateProgramOutcome);
router.delete('/program-outcomes/:id', authorize('academics', 'delete', { subDomain: 'obe' }), ctrl.deleteProgramOutcome);

// Elective Allocations
router.get('/elective-allocations', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.listElectiveAllocations);
router.post('/elective-allocations', authorize('academics', 'create', { subDomain: 'structure' }), validate(createElectiveAllocationSchema), ctrl.createElectiveAllocation);
router.put('/elective-allocations/:id', authorize('academics', 'update', { subDomain: 'structure' }), validate(updateElectiveAllocationSchema), ctrl.updateElectiveAllocation);
router.delete('/elective-allocations/:id', authorize('academics', 'delete', { subDomain: 'structure' }), ctrl.deleteElectiveAllocation);

// Lesson Plans
router.get('/lesson-plans', authorize('academics', 'read', { subDomain: 'lesson-plans' }), ctrl.listLessonPlans);
router.post('/lesson-plans', authorize('academics', 'create', { subDomain: 'lesson-plans' }), validate(createLessonPlanSchema), ctrl.createLessonPlan);
router.put('/lesson-plans/:id', authorize('academics', 'update', { subDomain: 'lesson-plans' }), validate(updateLessonPlanSchema), ctrl.updateLessonPlan);
router.delete('/lesson-plans/:id', authorize('academics', 'delete', { subDomain: 'lesson-plans' }), ctrl.deleteLessonPlan);

// Course Feedback
router.get('/course-feedback', authorize('academics', 'read', { subDomain: 'feedback' }), ctrl.listCourseFeedback);
router.post('/course-feedback', authorize('academics', 'create', { subDomain: 'feedback' }), validate(createCourseFeedbackSchema), ctrl.createCourseFeedback);
router.delete('/course-feedback/:id', authorize('academics', 'delete', { subDomain: 'feedback' }), ctrl.deleteCourseFeedback);

// ═══ W02: Curriculum Instantiation & Calendar Publish ═════════
router.post('/curriculum/instantiate', authorize('academics', 'create', { subDomain: 'structure' }), validate(instantiateCurriculumSchema), ctrl.instantiateSemesterCurriculum);
router.post('/academic-calendar/:id/publish', authorize('academics', 'update', { subDomain: 'calendar' }), ctrl.publishAcademicCalendar);

// ═══ W02: Section Formation & Lab Batch Creation ═════════════
router.post('/sections/form', authorize('academics', 'create', { subDomain: 'structure' }), validate(formSectionsSchema), ctrl.formSections);
router.post('/sections/:id/lab-batches', authorize('academics', 'create', { subDomain: 'structure' }), validate(createLabBatchesSchema), ctrl.createLabBatches);

// ═══ W02: Faculty Assignment & Timetable Conflict Detection ═════
router.post('/offerings/:id/assign-faculty', authorize('academics', 'update', { subDomain: 'course-offerings' }), validate(assignFacultySchema), ctrl.assignFacultyToOffering);
// Superseded for class-change conflicts: class-exception-service.checkRescheduleConflicts is the real
// section/room check that spec §5.1 means (R2); this route keeps its legacy draft-conflict behaviour.
router.get('/timetables/:id/conflicts', authorize('academics', 'read', { subDomain: 'timetable' }), ctrl.detectTimetableConflicts);

// ═══ W02: Timetable Substitution & Elective Allocation ═════════
router.put('/timetable-slots/:id/substitute', authorize('academics', 'update', { subDomain: 'timetable' }), validate(applySubstitutionSchema), ctrl.applySubstitution);
router.post('/elective-allocations/optimize', authorize('academics', 'create', { subDomain: 'structure' }), validate(optimizeElectiveAllocationsSchema), ctrl.optimizeElectiveAllocations);
router.post('/elective-allocations/finalize', authorize('academics', 'create', { subDomain: 'structure' }), validate(finalizeElectiveAllocationsSchema), ctrl.finalizeElectiveAllocations);

// ═══ W02: Attendance Summary & Alerts ═════════════════════════

// Attendance Summaries
router.get('/attendance-summary', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.listAttendanceSummaries);
router.post('/attendance-summary/refresh', authorize('academics', 'create', { subDomain: 'attendance' }), validate(refreshAttendanceSummarySchema), ctrl.refreshAttendanceSummary);

// Attendance Alerts
router.get('/attendance-alerts', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.listAttendanceAlerts);

// ─── Class exceptions (spec §5.2): reads through RBAC; writes through the per-actor check (§5.1) ───
router.get('/class-exceptions/preview', authenticate, authorize('academics', 'read', { subDomain: 'timetable' }), validate(classExceptionPreviewQuerySchema, 'query'), classExc.previewClassException);
router.get('/class-exceptions', authenticate, authorize('academics', 'read', { subDomain: 'timetable' }), validate(classExceptionListQuerySchema, 'query'), classExc.listClassExceptions);
router.post('/class-exceptions', authenticate, validate(createClassExceptionBodySchema), classExc.createClassException);
router.delete('/class-exceptions/:id', authenticate, classExc.revokeClassException);

// ═══ W02: Condonation Request Workflow ═══════════════════════

// Condonation Requests
router.post('/condonation-requests', authorize('academics', 'create', { subDomain: 'attendance' }), validate(submitCondonationRequestSchema), ctrl.submitCondonationRequest);
router.get('/condonation-requests', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.listCondonationRequests);
router.get('/condonation-requests/:id', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.getCondonationRequest);
router.put('/condonation-requests/:id/review', authorize('academics', 'approve', { subDomain: 'exams' }), validate(reviewCondonationRequestSchema), ctrl.reviewCondonationRequest);

// ═══ W02: CIE Computation Engine ═══════════════════════════
router.post('/internal-assessments/compute-cie', authorize('academics', 'create', { subDomain: 'internal-assessments' }), validate(computeCIESchema), ctrl.computeCIEForOffering);

// ═══ W02: Assignments ═══════════════════════════════════════
router.get('/assignments', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.listAssignments);
router.get('/assignments/:id', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.getAssignment);
router.post('/assignments', authorize('academics', 'create', { subDomain: 'coursework' }), validate(createAssignmentSchema), ctrl.createAssignment);
router.put('/assignments/:id', authorize('academics', 'update', { subDomain: 'coursework' }), validate(updateAssignmentSchema), ctrl.updateAssignment);
router.delete('/assignments/:id', authorize('academics', 'delete', { subDomain: 'coursework' }), ctrl.deleteAssignment);

// ═══ W02: Submissions ═══════════════════════════════════════
router.get('/submissions', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.listSubmissions);
router.get('/submissions/:id', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.getSubmission);
router.post('/submissions', authorize('academics', 'create', { subDomain: 'coursework' }), validate(createSubmissionSchema), ctrl.createSubmission);
router.put('/submissions/:id/grade', authorize('academics', 'update', { subDomain: 'coursework' }), validate(gradeSubmissionSchema), ctrl.gradeSubmission);
router.delete('/submissions/:id', authorize('academics', 'delete', { subDomain: 'coursework' }), ctrl.deleteSubmission);

// ═══ W02: Quizzes ═══════════════════════════════════════════
router.get('/quizzes', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.listQuizzes);
router.get('/quizzes/:id', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.getQuiz);
router.post('/quizzes', authorize('academics', 'create', { subDomain: 'coursework' }), validate(createQuizSchema), ctrl.createQuiz);
router.put('/quizzes/:id', authorize('academics', 'update', { subDomain: 'coursework' }), validate(updateQuizSchema), ctrl.updateQuiz);
router.delete('/quizzes/:id', authorize('academics', 'delete', { subDomain: 'coursework' }), ctrl.deleteQuiz);

// ═══ W02: Quiz Attempts ═════════════════════════════════════
router.get('/quiz-attempts', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.listQuizAttempts);
router.get('/quiz-attempts/:id', authorize('academics', 'read', { subDomain: 'coursework' }), ctrl.getQuizAttempt);
router.post('/quiz-attempts', authorize('academics', 'create', { subDomain: 'coursework' }), validate(submitQuizAttemptSchema), ctrl.submitQuizAttempt);
router.delete('/quiz-attempts/:id', authorize('academics', 'delete', { subDomain: 'coursework' }), ctrl.deleteQuizAttempt);

// ═══ W02: Course Delivery Progress ══════════════════════════
router.post('/offerings/:id/update-progress', authorize('academics', 'update', { subDomain: 'lesson-plans' }), ctrl.updateCourseDeliveryProgress);

// ═══ W02: Hall Ticket Eligibility ═══════════════════════════
router.get('/eligibility/check', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.checkHallTicketEligibility);
router.post('/eligibility/bulk-check', authorize('academics', 'create', { subDomain: 'exams' }), validate(checkBulkEligibilitySchema), ctrl.checkBulkEligibility);

// ═══ W02: Exam Fee & Seating ════════════════════════════════
router.post('/exam-fees/generate', authorize('academics', 'create', { subDomain: 'exams' }), validate(generateExamFeeInvoiceSchema), ctrl.generateExamFeeInvoice);

// Seating Plans
router.get('/seating-plans', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, ctrl.listSeatingPlans);
router.post('/seating-plans', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(createSeatingPlanSchema_w02), ctrl.createSeatingPlan);
router.put('/seating-plans/:id', authorize('academics', 'update', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(updateSeatingPlanSchema), ctrl.updateSeatingPlan);
router.delete('/seating-plans/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examBranchConfidentialOnly, ctrl.deleteSeatingPlan);

// Invigilation Rosters
router.get('/invigilation-rosters', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, ctrl.listInvigilationRosters);
router.post('/invigilation-rosters', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(createInvigilationRosterSchema), ctrl.createInvigilationRoster);
router.put('/invigilation-rosters/:id', authorize('academics', 'update', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(updateInvigilationRosterSchema), ctrl.updateInvigilationRoster);
router.delete('/invigilation-rosters/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examBranchConfidentialOnly, ctrl.deleteInvigilationRoster);

// ═══ W02: Hall Tickets ══════════════════════════════════════
router.post('/hall-tickets/generate', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(generateHallTicketsSchema), ctrl.generateHallTickets);
router.get('/hall-tickets', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, ctrl.listHallTickets);
router.get('/hall-tickets/:id', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, ctrl.getHallTicket);

// ═══ W02: Bulk Mark Entry ═══════════════════════════════════
router.post('/external-marks/bulk-enter', authorize('academics', 'create', { subDomain: 'evaluation' }), validate(bulkEnterExternalMarksSchema), ctrl.bulkEnterExternalMarks);
router.post('/external-marks/validate', authorize('academics', 'update', { subDomain: 'evaluation' }), validate(validateExternalMarksSchema), ctrl.validateExternalMarks);

// ═══ W02: Grade Computation ═════════════════════════════════
router.post('/grades/compute', authorize('academics', 'create', { subDomain: 'results' }), validate(computeGradesSchema), ctrl.computeGradesForSemester);

// ═══ W02: SGPA/CGPA Computation ═══════════════════════════════
router.post('/semester-results/compute', authorize('academics', 'create', { subDomain: 'results' }), validate(computeSemesterResultsSchema), ctrl.computeSemesterResults);

// ═══ W02: Result Publication ═════════════════════════════════
router.post('/semester-results/transition', authorizeResultTransition, validate(transitionResultStatusSchema), ctrl.transitionResultStatus);

// ═══ W02: Revaluation Requests ═══════════════════════════════
router.get('/revaluation-requests', authorize('academics', 'read', { subDomain: 'results' }), ctrl.listRevaluationRequests);
router.get('/revaluation-requests/:id', authorize('academics', 'read', { subDomain: 'results' }), ctrl.getRevaluationRequest);
router.post('/revaluation-requests', authorize('academics', 'create', { subDomain: 'results' }), validate(submitRevaluationRequestSchema), ctrl.submitRevaluationRequest);
router.put('/revaluation-requests/:id/process', authorize('academics', 'update', { subDomain: 'results' }), validate(processRevaluationRequestSchema), ctrl.processRevaluationRequest);

// ═══ W02: Backlogs ══════════════════════════════════════════
router.get('/backlogs', authorize('academics', 'read', { subDomain: 'results' }), ctrl.listBacklogs);
router.get('/backlogs/:id', authorize('academics', 'read', { subDomain: 'results' }), ctrl.getBacklog);
router.put('/backlogs/:id', authorize('academics', 'update', { subDomain: 'results' }), validate(updateBacklogSchema_w02), ctrl.updateBacklog);

// ═══ W02: Supplementary Exams ═══════════════════════════════
router.post('/supplementary-exams/schedule', authorize('academics', 'create', { subDomain: 'exams' }), validate(scheduleSupplementaryExamsSchema), ctrl.scheduleSupplementaryExams);

// ═══ W02: Backlog Clearance ══════════════════════════════════
router.put('/backlogs/:id/clear', authorize('academics', 'update', { subDomain: 'results' }), validate(clearBacklogSchema), ctrl.clearBacklog);

// ═══ W02: Promotion/Detention ════════════════════════════════
router.post('/promotions/determine', authorize('academics', 'create', { subDomain: 'results' }), validate(determinePromotionsSchema), ctrl.determinePromotions);
router.get('/promotions', authorize('academics', 'read', { subDomain: 'results' }), ctrl.listPromotionDecisions);
router.get('/promotions/:id', authorize('academics', 'read', { subDomain: 'results' }), ctrl.getPromotionDecision);
router.put('/promotions/:id', authorize('academics', 'update', { subDomain: 'results' }), validate(updatePromotionDecisionSchema_w02), ctrl.updatePromotionDecision);

// ═══ W02: OBE Attainment ════════════════════════════════════
router.post('/obe/co-attainment/compute', authorize('academics', 'create', { subDomain: 'obe' }), validate(computeCOAttainmentSchema), ctrl.computeCOAttainmentForSemester);
router.post('/obe/po-attainment/compute', authorize('academics', 'create', { subDomain: 'obe' }), validate(computePOAttainmentSchema), ctrl.computePOAttainment);
router.post('/obe/programme-health/compute', authorize('academics', 'create', { subDomain: 'obe' }), validate(computeProgrammeHealthSchema), ctrl.computeProgrammeHealth);

// ═══ W02 Phase 3: Compliance Evidence Feed ══════════════════════
router.post('/compliance/evidence-feed', authorize('academics', 'create', { subDomain: 'obe' }), validate(feedComplianceEvidenceSchema), ctrl.feedComplianceEvidence);

// ═══ W02 Phase 3: Dashboards ════════════════════════════════════
router.get('/dashboards/academic-performance', authorize('academics', 'read', { subDomain: 'results' }), ctrl.getAcademicPerformanceDashboard);
router.get('/dashboards/attendance-analytics', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.getAttendanceAnalyticsDashboard);

// ═══ W02 Phase 3: Risk Alerts ═══════════════════════════════════
router.post('/risk-alerts/generate', authorize('academics', 'create', { subDomain: 'attendance' }), validate(generateRiskAlertsSchema), ctrl.generateRiskAlerts);

// ═══ W02 Phase 3: Student Lifecycle ═════════════════════════════
router.post('/students/transition-states', authorize('academics', 'create', { subDomain: 'structure' }), validate(transitionStudentStatesSchema), ctrl.transitionStudentStates);
router.post('/students/append-history', authorize('academics', 'create', { subDomain: 'structure' }), validate(appendAcademicHistorySchema), ctrl.appendAcademicHistory);
router.post('/transcripts/generate', authorize('academics', 'create', { subDomain: 'results' }), validate(generateTranscriptSchema), ctrl.generateTranscript);

// ═══ W02 Phase 3: Notifications ═════════════════════════════════
router.post('/notifications/dispatch', authorize('academics', 'create', { subDomain: 'results' }), validate(dispatchAcademicNotificationsSchema), ctrl.dispatchAcademicNotifications);

// ═══ W02 Phase 3: JNTU Integration Stubs ════════════════════════
router.post('/jntu/submit-results', authorize('academics', 'create', { subDomain: 'results' }), validate(submitResultsToJNTUSchema), ctrl.submitResultsToJNTU);
router.post('/jntu/fetch-regulations', authorize('academics', 'create', { subDomain: 'results' }), ctrl.fetchJNTURegulations);

// ═══ W02 Academic Delivery Routes ═══════════════════════════

// ── Curriculum & Scheduling ────────────────────────────────
router.post('/curriculum/instantiate', authorize('academics', 'create', { subDomain: 'structure' }), validate(instantiateCurriculumSchema), ctrl.instantiateCurriculumCtrl);
router.post('/sections/form', authorize('academics', 'create', { subDomain: 'structure' }), validate(formSectionsSchema), ctrl.formSectionsCtrl);
router.put('/offerings/:id/assign-faculty', authorize('academics', 'update', { subDomain: 'course-offerings' }), validate(assignFacultySchema), ctrl.assignFacultyCtrl);
router.post('/elective-allocations/optimize', authorize('academics', 'create', { subDomain: 'structure' }), validate(optimizeElectivesSchema), ctrl.optimizeElectivesCtrl);
router.post('/elective-allocations/finalize', authorize('academics', 'update', { subDomain: 'structure' }), validate(optimizeElectivesSchema), ctrl.finalizeElectivesCtrl);
router.get('/timetables/:id/conflicts', authorize('academics', 'read', { subDomain: 'timetable' }), ctrl.detectConflictsCtrl);

// ── Attendance ─────────────────────────────────────────────
router.post('/attendance/compute-summary', authorize('academics', 'create', { subDomain: 'attendance' }), ctrl.computeAttendanceSummaryCtrl);
router.get('/attendance/check-threshold', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.checkAttendanceThresholdCtrl);
router.post('/attendance-alerts/generate', authorize('academics', 'create', { subDomain: 'attendance' }), ctrl.generateAttendanceAlertsCtrl);
router.put('/condonation-requests/:id/resolve', authorize('academics', 'approve', { subDomain: 'exams' }), validate(resolveCondonationSchema), ctrl.resolveCondonationCtrl);

// ── CIE & Marks ────────────────────────────────────────────
router.post('/internal-assessments/compute-batch-cie', authorize('academics', 'update', { subDomain: 'internal-assessments' }), ctrl.computeBatchCIECtrl);
router.post('/external-marks/bulk', authorize('academics', 'create', { subDomain: 'evaluation' }), validate(bulkExternalMarksSchema), ctrl.bulkEnterExternalMarksCtrl);

// ── Results & Promotion ────────────────────────────────────
router.post('/results/compute', authorize('academics', 'create', { subDomain: 'results' }), validate(computeResultsSchema), ctrl.computeResultsCtrl);
router.post('/results/publish', authorize('academics', 'approve', { subDomain: 'results' }), validate(publishResultsSchema), ctrl.publishResultsCtrl);
router.post('/results/promote', authorize('academics', 'update', { subDomain: 'results' }), validate(promoteStudentsSchema), ctrl.promoteStudentsCtrl);
router.post('/backlogs', authorize('academics', 'create', { subDomain: 'results' }), validate(registerBacklogSchema), ctrl.registerBacklogCtrl);

// ── Exam Management ────────────────────────────────────────
router.post('/exam-registrations/check-eligibility', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.checkHallTicketEligibilityCtrl);
router.post('/exam-schedules/:id/seating-plan', authorize('academics', 'create', { subDomain: 'exams' }), validate(generateSeatingPlanSchema), ctrl.generateSeatingPlanCtrl);
router.post('/exam-schedules/:id/invigilation', authorize('academics', 'create', { subDomain: 'exams' }), validate(assignInvigilationSchema), ctrl.assignInvigilationCtrl);

// ── OBE ────────────────────────────────────────────────────
router.post('/obe/compute-co-attainment', authorize('academics', 'create', { subDomain: 'obe' }), validate(computeCOAttainmentSchema), ctrl.computeCOAttainmentCtrl);
router.post('/obe/aggregate-po-attainment', authorize('academics', 'create', { subDomain: 'obe' }), validate(aggregatePOAttainmentSchema), ctrl.aggregatePOAttainmentCtrl);
router.post('/obe/programme-health', authorize('academics', 'create', { subDomain: 'obe' }), validate(computeProgrammeHealthSchema), ctrl.computeProgrammeHealthCtrl);
router.post('/obe/attainment-runs', authorize('academics', 'create', { subDomain: 'obe' }), validate(createAttainmentRunSchema), ctrl.createAttainmentRunCtrl);

// ── Academic Reads ─────────────────────────────────────────
router.get('/students/:id/attendance-report', authorize('academics', 'read', { subDomain: 'attendance' }), ctrl.getStudentAttendanceReportCtrl);
router.get('/students/:id/academic-summary', authorize('academics', 'read', { subDomain: 'results' }), ctrl.getStudentAcademicSummaryCtrl);
router.get('/offerings/:id/delivery-progress', authorize('academics', 'read', { subDomain: 'course-offerings' }), ctrl.getCourseDeliveryProgressCtrl);
router.get('/exam-calendar', authorize('academics', 'read', { subDomain: 'exams' }), ctrl.getExamCalendarCtrl);
router.get('/enrollment-count', authorize('academics', 'read', { subDomain: 'structure' }), ctrl.getSemesterEnrollmentCountCtrl);

// ─── Examination Branch Phase 1 (Overview, Sessions, Policies, Validated Config) ─────
router.get('/exams/dashboard', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, validate(examDashboardQuerySchema, 'query'), examDash.getExamDashboardCtrl);

// Exam Sessions
router.get('/exam-sessions', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examSess.listExamSessionsCtrl);
router.get('/exam-sessions/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examSess.getExamSessionCtrl);
router.get('/exam-sessions/:id/history', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examSess.getExamSessionHistoryCtrl);
router.post('/exam-sessions', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamSessionSchema), examSess.createExamSessionCtrl);
router.put('/exam-sessions/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamSessionSchema), examSess.updateExamSessionCtrl);
router.post('/exam-sessions/:id/transition', authorize('academics', 'update', { subDomain: 'exams' }), validate(transitionExamSessionSchema), examSess.transitionExamSessionCtrl);
router.delete('/exam-sessions/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examSess.deleteExamSessionCtrl);

// Versioned Examination Policies
router.get('/exam-policies', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examPol.listExamPoliciesCtrl);
router.get('/exam-policies/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examPol.getExamPolicyCtrl);
router.get('/exam-policies/:id/history', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examPol.getExamPolicyHistoryCtrl);
router.post('/exam-policies', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamPolicySchema), examPol.createExamPolicyCtrl);
router.put('/exam-policies/:id/versions/:versionId', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamPolicyVersionSchema), examPol.updateExamPolicyVersionCtrl);
router.post('/exam-policies/:id/versions', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamPolicyVersionSchema), examPol.createNextPolicyVersionCtrl);
router.post('/exam-policies/:id/versions/:versionId/publish', authorize('academics', 'update', { subDomain: 'exams' }), examPol.publishExamPolicyVersionCtrl);
router.post('/exam-policies/:id/archive', authorize('academics', 'update', { subDomain: 'exams' }), examPol.archiveExamPolicyCtrl);
router.delete('/exam-policies/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examPol.deleteExamPolicyCtrl);

// Master-data CRUD for the 7 exam-config entities (Zod validated + ref-protected)
router.get('/exam-config/rooms', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listExamRooms);
router.get('/exam-config/rooms/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getExamRoom);
router.post('/exam-config/rooms', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamRoomSchema), examCfg.createExamRoom);
router.put('/exam-config/rooms/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamRoomSchema), examCfg.updateExamRoom);
router.delete('/exam-config/rooms/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteExamRoom);

router.get('/exam-config/evaluators', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listEvaluators);
router.get('/exam-config/evaluators/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getEvaluator);
router.post('/exam-config/evaluators', authorize('academics', 'create', { subDomain: 'exams' }), validate(createEvaluatorSchema), examCfg.createEvaluator);
router.put('/exam-config/evaluators/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateEvaluatorSchema), examCfg.updateEvaluator);
router.delete('/exam-config/evaluators/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteEvaluator);

router.get('/exam-config/grade-templates', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listGradeTemplates);
router.get('/exam-config/grade-templates/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getGradeTemplate);
router.post('/exam-config/grade-templates', authorize('academics', 'create', { subDomain: 'exams' }), validate(createGradeTemplateSchema), examCfg.createGradeTemplate);
router.put('/exam-config/grade-templates/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateGradeTemplateSchema), examCfg.updateGradeTemplate);
router.delete('/exam-config/grade-templates/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteGradeTemplate);

router.get('/exam-config/centre-templates', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listExamCentreTemplates);
router.get('/exam-config/centre-templates/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getExamCentreTemplate);
router.post('/exam-config/centre-templates', authorize('academics', 'create', { subDomain: 'exams' }), validate(createExamCentreTemplateSchema), examCfg.createExamCentreTemplate);
router.put('/exam-config/centre-templates/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateExamCentreTemplateSchema), examCfg.updateExamCentreTemplate);
router.delete('/exam-config/centre-templates/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteExamCentreTemplate);

router.get('/exam-config/question-papers', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listQuestionPapers);
router.get('/exam-config/question-papers/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getQuestionPaper);
router.post('/exam-config/question-papers', authorize('academics', 'create', { subDomain: 'exams' }), validate(createQuestionPaperSchema), examCfg.createQuestionPaper);
router.put('/exam-config/question-papers/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateQuestionPaperSchema), examCfg.updateQuestionPaper);
router.delete('/exam-config/question-papers/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteQuestionPaper);

router.get('/exam-config/signatures', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listSignatureTypes);
router.get('/exam-config/signatures/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getSignatureType);
router.post('/exam-config/signatures', authorize('academics', 'create', { subDomain: 'exams' }), validate(createSignatureTypeSchema), examCfg.createSignatureType);
router.put('/exam-config/signatures/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateSignatureTypeSchema), examCfg.updateSignatureType);
router.delete('/exam-config/signatures/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteSignatureType);

router.get('/exam-config/mooc-subjects', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.listMoocSubjects);
router.get('/exam-config/mooc-subjects/:id', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examCfg.getMoocSubject);
router.post('/exam-config/mooc-subjects', authorize('academics', 'create', { subDomain: 'exams' }), validate(createMoocSubjectSchema), examCfg.createMoocSubject);
router.put('/exam-config/mooc-subjects/:id', authorize('academics', 'update', { subDomain: 'exams' }), validate(updateMoocSubjectSchema), examCfg.updateMoocSubject);
router.delete('/exam-config/mooc-subjects/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examCfg.deleteMoocSubject);

// ─── Examination Branch Phase 2 (Notifications, Registrations, Eligibility, Fees, Timetables) ─────
// Exam Notifications + Juvi Notice Bridge
router.get('/exams/notifications', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.listExamNotificationsCtrl);
router.post('/exams/notifications', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(createExamNotificationSchema), examWorkflow.createExamNotificationCtrl);
router.put('/exams/notifications/:id', authorize('academics', 'update', { subDomain: 'exams' }), staffOnly, validate(updateExamNotificationSchema), examWorkflow.updateExamNotificationCtrl);
router.post('/exams/notifications/:id/approve', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, validate(notifyTransitionSchema), examWorkflow.approveExamNotificationCtrl);
router.post('/exams/notifications/:id/publish', authorizeExamPublish, staffOnly, validate(notifyTransitionSchema), examWorkflow.publishExamNotificationCtrl);

// Session-Aware Registrations & Attempt Tracking
router.get('/exams/registrations', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.listSessionRegistrationsCtrl);
router.post('/exams/registrations/preview', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(previewExamRegistrationSchema), examWorkflow.previewExamRegistrationsCtrl);
router.post('/exams/registrations/commit', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(commitExamRegistrationSchema), examWorkflow.commitExamRegistrationsCtrl);
router.post('/exams/registrations/:id/transition', authorizeRegistrationTransition, staffOnly, validate(transitionRegistrationStatusSchema), examWorkflow.transitionSessionRegistrationCtrl);
router.get('/exams/students/:studentId/attempts', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.getStudentAttemptHistoryCtrl);

// Policy-Pinned Eligibility & Condonation
router.post('/exams/eligibility/verify', authorize('academics', 'update', { subDomain: 'exams' }), staffOnly, validate(evaluateSessionEligibilitySchema), examWorkflow.verifySessionEligibilityCtrl);
router.post('/exams/eligibility/:registrationId/exception', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, validate(grantEligibilityExceptionSchema), examWorkflow.grantRegistrationExceptionCtrl);
router.post('/exams/condonations', authorize('academics', 'create', { subDomain: 'exams' }), validate(submitSessionCondonationSchema), examWorkflow.submitSessionCondonationCtrl);
router.post('/exams/condonations/:id/review', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, validate(reviewSessionCondonationSchema), examWorkflow.reviewSessionCondonationCtrl);

// Server-Calculated Idempotent Exam Fees
router.post('/exams/fees/preview', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, validate(examFeeScopeSchema), examWorkflow.previewSessionExamFeesCtrl);
router.post('/exams/fees/generate', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(examFeeScopeSchema), examWorkflow.generateBulkSessionExamFeesCtrl);
router.post('/exams/fees/reconcile', authorize('academics', 'update', { subDomain: 'exams' }), staffOnly, validate(examFeeScopeSchema), examWorkflow.reconcileSessionPaymentsCtrl);
router.post('/exams/fees/waiver', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, validate(examFeeWaiverSchema), examWorkflow.applySessionFeeWaiverCtrl);
router.get('/exams/fees/outstanding', authorize('academics', 'read', { subDomain: 'exams' }), staffOnly, examWorkflow.getSessionOutstandingFeeReportCtrl);

// Examination Timetables (Draft -> Approve -> Publish -> Revise/Cancel + Export)
router.get('/exams/timetables', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.listSessionTimetablesCtrl);
router.post('/exams/timetables/draft', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(createTimetableDraftSchema), examWorkflow.createTimetableDraftCtrl);
router.post('/exams/timetables/auto-generate', authorize('academics', 'create', { subDomain: 'exams' }), staffOnly, validate(autoGenerateTimetableSchema), examWorkflow.autoGenerateTimetableDraftsCtrl);
router.post('/exams/timetables/:id/approve', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, examWorkflow.approveTimetableScheduleCtrl);
router.post('/exams/timetables/:id/publish', authorize('academics', 'approve', { subDomain: 'exams' }), staffOnly, examWorkflow.publishTimetableScheduleCtrl);
router.post('/exams/timetables/:id/revise', authorize('academics', 'update', { subDomain: 'exams' }), staffOnly, validate(reviseTimetableSchema), examWorkflow.revisePublishedTimetableCtrl);
router.post('/exams/timetables/:id/cancel', authorize('academics', 'update', { subDomain: 'exams' }), staffOnly, validate(cancelTimetableSchema), examWorkflow.cancelTimetableScheduleCtrl);
router.get('/exams/timetables/export/pdf', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.exportSessionTimetablePdfCtrl);
router.get('/exams/timetables/export/csv', authorize('academics', 'read', { subDomain: 'exams' }), examWorkflow.exportSessionTimetableCsvCtrl);

// ─── Examination Branch Phase 3 (Centres, Seating, Invigilation, Hall Tickets, Ops) ─────
// Session Centres & Master Room Allocations
router.get('/exams/centres', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.listSessionCentresCtrl);
router.post('/exams/centres/allocate', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(allocateSessionCentresSchema), examWorkflow.allocateSessionCentresCtrl);
router.delete('/exams/centres/:id', authorize('academics', 'delete', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.releaseSessionCentreCtrl);

// Seating Plans & Grid Allocation
router.get('/exams/seating', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, examWorkflow.listSessionSeatingPlansCtrl);
router.post('/exams/seating/generate', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(generateSeatingSchema), examWorkflow.generateSessionSeatingPlanCtrl);
router.post('/exams/seating/swap', authorize('academics', 'update', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(swapSeatsSchema), examWorkflow.swapSeatingAssignmentsCtrl);
router.post('/exams/seating/:id/finalize', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.finalizeSeatingPlanCtrl);
router.get('/exams/seating/export/pdf', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.exportSeatingPlanPdfCtrl);
router.get('/exams/seating/export/csv', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.exportSeatingPlanCsvCtrl);

// Invigilation Roster & Narrow Scoped Faculty Duties Entry
router.get('/exams/invigilation', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.listSessionInvigilationCtrl);
router.post('/exams/invigilation/generate', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(generateInvigilationSchema), examWorkflow.generateSessionInvigilationCtrl);
router.post('/exams/invigilation/assign', authorize('academics', 'update', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(assignOrReplaceDutySchema), examWorkflow.assignOrReplaceDutyCtrl);
router.post('/exams/invigilation/:id/publish', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(publishInvigilationSchema), examWorkflow.publishInvigilationRosterCtrl);
router.get('/exams/my-duties', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrFaculty, staffOnly, examWorkflow.listMyFacultyDutiesCtrl);

// Hall Tickets (Draft -> Issue -> Revoke/Reissue -> Single/Bulk QR PDF)
router.get('/exams/hall-tickets', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, examWorkflow.listSessionHallTicketsCtrl);
router.get('/exams/hall-tickets/preview', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.previewHallTicketCandidatesCtrl);
router.post('/exams/hall-tickets/generate', authorizeHallTicketGenerate, examBranchConfidentialOnly, validate(generateHallTicketsPhase3Schema), examWorkflow.generateSessionHallTicketsCtrl);
router.post('/exams/hall-tickets/issue', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(issueHallTicketsSchema), examWorkflow.issueSessionHallTicketsCtrl);
router.post('/exams/hall-tickets/:id/revoke', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(hallTicketReasonSchema), examWorkflow.revokeSessionHallTicketCtrl);
router.post('/exams/hall-tickets/:id/reissue', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(hallTicketReasonSchema), examWorkflow.reissueSessionHallTicketCtrl);
router.get('/exams/hall-tickets/export/pdf', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.exportBulkHallTicketsPdfCtrl);
router.get('/exams/hall-tickets/:id/pdf', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrSelf, examWorkflow.exportHallTicketPdfCtrl);

// Exam-Day Attendance, Confidential Incidents, Serial Booklets & Accommodations
router.get('/exams/attendance/roster', authorize('academics', 'read', { subDomain: 'exams' }), examBranchOrFaculty, staffOnly, examWorkflow.getScheduleAttendanceRosterCtrl);
router.post('/exams/attendance/save', authorizeExamAttendanceWrite, examBranchOrFaculty, staffOnly, validate(saveAttendanceSchema), examWorkflow.saveExamAttendanceDraftCtrl);
router.post('/exams/attendance/finalize', authorizeExamAttendanceWrite, examBranchOrFaculty, staffOnly, validate(finalizeAttendanceSchema), examWorkflow.finalizeExamAttendanceCtrl);
router.post('/exams/attendance/:scheduleId/correct', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(correctAttendanceSchema), examWorkflow.correctExamAttendanceCtrl);

router.get('/exams/incidents', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.listExamIncidentsCtrl);
router.post('/exams/incidents', authorizeExamAttendanceWrite, examBranchOrFaculty, staffOnly, validate(reportIncidentSchema), examWorkflow.reportExamIncidentCtrl);
router.post('/exams/incidents/:id/review', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(reviewIncidentSchema), examWorkflow.reviewExamIncidentCtrl);

router.get('/exams/booklets', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.listExamBookletsCtrl);
router.post('/exams/booklets/issue', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(issueBookletBundleSchema), examWorkflow.issueBookletBundleCtrl);
router.post('/exams/booklets/:id/usage', authorizeExamAttendanceWrite, examBranchOrFaculty, staffOnly, validate(recordBookletUsageSchema), examWorkflow.recordBookletUsageCtrl);
router.post('/exams/booklets/:id/reconcile', authorize('academics', 'update', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(reconcileBookletSchema), examWorkflow.reconcileBookletBundleCtrl);

router.get('/exams/accommodations', authorize('academics', 'read', { subDomain: 'exams' }), examBranchConfidentialOnly, examWorkflow.listExamAccommodationsCtrl);
router.post('/exams/accommodations', authorize('academics', 'create', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(createAccommodationSchema), examWorkflow.upsertExamAccommodationCtrl);
router.post('/exams/accommodations/:id/decide', authorize('academics', 'approve', { subDomain: 'exams' }), examBranchConfidentialOnly, validate(decideAccommodationSchema), examWorkflow.decideExamAccommodationCtrl);

// ─── Examination Branch Phase 4 (Confidential Question Papers, Scripts, Evaluator Bundles & Marks) ─────
// Confidential Question Paper Vault (strict Exam Branch + scoped setter/reviewer routes)
router.get('/exams/question-papers/my', authorize('academics', 'read', { subDomain: 'exams' }), strictExamBranchOrFaculty, staffOnly, examWorkflow.listMyQuestionPapersCtrl);
router.get('/exams/question-papers', authorize('academics', 'read', { subDomain: 'exams' }), strictExamBranchOnly, validate(listQuestionPapersQuerySchema, 'query'), examWorkflow.listQuestionPapersCtrl);
router.post('/exams/question-papers', authorize('academics', 'create', { subDomain: 'exams' }), strictExamBranchOnly, validate(createQuestionPaperVaultSchema), examWorkflow.createQuestionPaperCtrl);
router.post('/exams/question-papers/:id/upload', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, examWorkflow.qpFileUpload.single('file'), examWorkflow.examUploadMulterError, examWorkflow.uploadQuestionPaperBinaryCtrl);
router.post('/exams/question-papers/:id/submit', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, validate(qpRemarksSchema), examWorkflow.submitQuestionPaperCtrl);
router.post('/exams/question-papers/:id/scrutinize', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, validate(scrutinizeQuestionPaperSchema), examWorkflow.scrutinizeQuestionPaperCtrl);
router.post('/exams/question-papers/:id/moderate', authorize('academics', 'update', { subDomain: 'exams' }), strictExamBranchOnly, validate(moderateQuestionPaperSchema), examWorkflow.moderateQuestionPaperCtrl);
router.post('/exams/question-papers/:id/approve', authorize('academics', 'approve', { subDomain: 'exams' }), strictExamBranchOnly, validate(qpRemarksSchema), examWorkflow.approveQuestionPaperCtrl);
router.post('/exams/question-papers/:id/release', authorize('academics', 'approve', { subDomain: 'exams' }), strictExamBranchOnly, validate(releaseQuestionPaperSchema), examWorkflow.releaseQuestionPaperCtrl);
router.get('/exams/question-papers/:id/file', authorize('academics', 'read', { subDomain: 'exams' }), strictExamBranchOrFaculty, staffOnly, examWorkflow.downloadQuestionPaperBinaryCtrl);
router.get('/exams/question-papers/:id/audit-logs', authorize('academics', 'read', { subDomain: 'exams' }), strictExamBranchOnly, examWorkflow.getQuestionPaperAuditLogsCtrl);

// Anonymous Evaluation Scripts, Evaluator Allocation & Marks Entry/Import/Verification/Moderation/Lock
router.post('/exams/evaluation/scripts/generate', authorize('academics', 'create', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(generateScriptsSchema), examWorkflow.generateAnonymousScriptsCtrl);
router.get('/exams/evaluation/scripts', authorize('academics', 'read', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(listScriptsQuerySchema, 'query'), examWorkflow.listExamScriptsCtrl);
router.get('/exams/evaluation/allocations', authorize('academics', 'read', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(listAllocationsQuerySchema, 'query'), examWorkflow.listEvaluatorAllocationsCtrl);
router.post('/exams/evaluation/allocations', authorize('academics', 'create', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(allocateEvaluatorBundleSchema), examWorkflow.allocateEvaluatorBundleCtrl);
router.get('/exams/evaluation/my-allocations', authorize('academics', 'read', { subDomain: 'evaluation' }), strictExamBranchOrFaculty, staffOnly, examWorkflow.listMyEvaluatorAllocationsCtrl);
router.get('/exams/evaluation/my-scripts', authorize('academics', 'read', { subDomain: 'evaluation' }), strictExamBranchOrFaculty, staffOnly, validate(listMyScriptsQuerySchema, 'query'), examWorkflow.listMyMaskedScriptsCtrl);

router.get('/exams/evaluation/marks', authorize('academics', 'read', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(listSessionMarksQuerySchema, 'query'), examWorkflow.listSessionExternalMarksCtrl);
router.post('/exams/evaluation/marks/enter', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, validate(enterMarksBatchSchema), examWorkflow.enterMarksBatchCtrl);
router.post('/exams/evaluation/marks/import/preview', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, examWorkflow.marksSpreadsheetUpload.single('file'), examWorkflow.examUploadMulterError, examWorkflow.previewMarksSpreadsheetCtrl);
router.post('/exams/evaluation/marks/import/commit', authorizeEvalOrMarksWrite, strictExamBranchOrFaculty, staffOnly, examWorkflow.marksSpreadsheetUpload.single('file'), examWorkflow.examUploadMulterError, examWorkflow.commitMarksSpreadsheetCtrl);
router.post('/exams/evaluation/marks/verify', authorize('academics', 'update', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(verifyMarksBatchSchema), examWorkflow.verifyMarksBatchCtrl);
router.post('/exams/evaluation/marks/moderate', authorize('academics', 'update', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(moderateMarksBatchSchema), examWorkflow.moderateMarksBatchCtrl);
router.post('/exams/evaluation/marks/lock', authorize('academics', 'update', { subDomain: 'evaluation' }), strictExamBranchOnly, validate(lockCourseMarksSchema), examWorkflow.lockCourseSessionMarksCtrl);
router.post('/exams/evaluation/marks/:id/unlock-or-correct', authorize('academics', 'approve', { subDomain: 'exams' }), strictExamBranchOnly, validate(unlockOrCorrectMarkSchema), examWorkflow.unlockOrCorrectLockedMarkCtrl);

// ─── Examination Branch Phase 5 (Authoritative Policy-Driven Results, Versioning & Publication) ─────
router.get('/exams/results/analytics', authorize('academics', 'read', { subDomain: 'results' }), examBranchConfidentialOnly, validate(resultAnalyticsQuerySchema, 'query'), examWorkflow.getSessionResultAnalyticsCtrl);
router.get('/exams/results', authorize('academics', 'read', { subDomain: 'results' }), examBranchOrSelf, validate(listSessionResultsQuerySchema, 'query'), examWorkflow.listSessionResultsCtrl);
router.get('/exams/results/:id/versions', authorize('academics', 'read', { subDomain: 'results' }), examBranchOrSelf, examWorkflow.listResultVersionsCtrl);
router.post('/exams/results/preview', authorize('academics', 'read', { subDomain: 'results' }), examBranchConfidentialOnly, validate(previewSessionResultsSchema), examWorkflow.previewSessionResultsCtrl);
router.post('/exams/results/compute', authorize('academics', 'create', { subDomain: 'results' }), strictExamBranchOnly, validate(computeSessionResultsSchema), examWorkflow.computeSessionResultsCtrl);
router.post('/exams/results/dept-verify', authorize('academics', 'update', { subDomain: 'results' }), examBranchConfidentialOnly, validate(deptVerifyResultsSchema), examWorkflow.deptVerifyResultsCtrl);
router.post('/exams/results/board-review', authorize('academics', 'update', { subDomain: 'results' }), strictExamBranchOnly, validate(boardReviewResultsSchema), examWorkflow.boardReviewResultsCtrl);
router.post('/exams/results/approve', authorize('academics', 'approve', { subDomain: 'results' }), strictExamBranchOnly, validate(approveOrPublishResultsSchema), examWorkflow.approveSessionResultsCtrl);
router.post('/exams/results/publish', authorize('academics', 'approve', { subDomain: 'results' }), strictExamBranchOnly, validate(approveOrPublishResultsSchema), examWorkflow.publishSessionResultsCtrl);
router.post('/exams/results/:id/correct', authorize('academics', 'approve', { subDomain: 'results' }), strictExamBranchOnly, validate(correctPublishedResultSchema), examWorkflow.correctPublishedResultCtrl);

export default router;
