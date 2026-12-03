import { Types } from 'mongoose';
import { z } from 'zod';

const objectIdSchema = z
  .string()
  .trim()
  .refine((v) => Types.ObjectId.isValid(v), 'Invalid identifier');

const optionalObjectId = z
  .union([objectIdSchema, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : undefined));

// ─── Notifications ──────────────────────────────────────────────────────────

const attachmentSchema = z.object({
  key: z.string().trim().min(1),
  name: z.string().trim().min(1).max(200),
  mime: z.string().trim().min(1).max(120),
  size: z.coerce.number().int().min(1),
});

export const createExamNotificationSchema = z
  .object({
    examSessionId: objectIdSchema,
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(200),
    body: z.string().trim().min(5, 'Notification body is required').max(10000),
    category: z
      .enum([
        'announcement',
        'registration_open',
        'registration_close',
        'late_registration',
        'fee_instructions',
        'timetable_release',
        'timetable_revision',
        'general',
      ])
      .default('announcement'),
    priority: z.enum(['routine', 'important', 'urgent']).default('important'),
    urgentReason: z.string().trim().max(300).optional(),
    targetCriteria: z
      .object({
        programmeIds: z.array(objectIdSchema).default([]),
        departmentIds: z.array(objectIdSchema).default([]),
        semesterIds: z.array(objectIdSchema).default([]),
      })
      .default({ programmeIds: [], departmentIds: [], semesterIds: [] }),
    attachments: z.array(attachmentSchema).default([]),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.priority === 'urgent' && !v.urgentReason?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['urgentReason'],
        message: 'Urgent notifications require a reason',
      });
    }
  });

export const updateExamNotificationSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    body: z.string().trim().min(5).max(10000).optional(),
    category: z
      .enum([
        'announcement',
        'registration_open',
        'registration_close',
        'late_registration',
        'fee_instructions',
        'timetable_release',
        'timetable_revision',
        'general',
      ])
      .optional(),
    priority: z.enum(['routine', 'important', 'urgent']).optional(),
    urgentReason: z.string().trim().max(300).optional(),
    targetCriteria: z
      .object({
        programmeIds: z.array(objectIdSchema).default([]),
        departmentIds: z.array(objectIdSchema).default([]),
        semesterIds: z.array(objectIdSchema).default([]),
      })
      .optional(),
    attachments: z.array(attachmentSchema).optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const notifyTransitionSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
    office: z.string().trim().max(80).optional(),
  })
  .strict();

// ─── Registration ───────────────────────────────────────────────────────────

export const previewExamRegistrationSchema = z
  .object({
    examSessionId: objectIdSchema,
    mode: z.enum(['cohort', 'individual', 'backlog', 'improvement']).default('cohort'),
    studentIds: z.array(objectIdSchema).optional(),
    programmeId: optionalObjectId,
    departmentId: optionalObjectId,
    semesterId: optionalObjectId,
    courseIds: z.array(objectIdSchema).optional(),
    entries: z
      .array(
        z.object({
          studentId: objectIdSchema,
          courseOfferingId: objectIdSchema,
          semesterId: optionalObjectId,
        }),
      )
      .optional(),
    allowLateWindow: z.boolean().optional(),
  })
  .strict();

export const commitExamRegistrationSchema = previewExamRegistrationSchema.extend({
  allowLateWindow: z.boolean().default(true),
});

export const transitionRegistrationStatusSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'cancel']),
    reason: z.string().trim().max(400).optional(),
    countsTowardAttemptLimit: z.boolean().default(false),
  })
  .strict()
  .superRefine((v, ctx) => {
    if ((v.action === 'reject' || v.action === 'cancel') && (!v.reason || v.reason.length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A reason is required to reject or cancel an exam registration',
      });
    }
  });

// ─── Eligibility & Condonation ──────────────────────────────────────────────

export const evaluateSessionEligibilitySchema = z
  .object({
    examSessionId: objectIdSchema,
    studentId: optionalObjectId,
    registrationIds: z.array(objectIdSchema).optional(),
  })
  .strict();

export const grantEligibilityExceptionSchema = z
  .object({
    reason: z.string().trim().min(5, 'Audit reason is required (min 5 characters)').max(500),
  })
  .strict();

export const submitSessionCondonationSchema = z
  .object({
    examSessionId: objectIdSchema,
    studentId: objectIdSchema,
    courseOfferingId: objectIdSchema,
    semesterId: objectIdSchema,
    reason: z.enum(['medical', 'od', 'family_emergency', 'other']),
    description: z.string().trim().min(5).max(1000),
    supportingDocuments: z.array(z.string().trim().max(500)).default([]),
    classesRequested: z.coerce.number().int().min(1).max(200),
  })
  .strict();

export const reviewSessionCondonationSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    reviewRemarks: z.string().trim().max(500).optional(),
  })
  .strict();

// ─── Exam Fees ──────────────────────────────────────────────────────────────

export const examFeeScopeSchema = z
  .object({
    examSessionId: objectIdSchema,
    feeKind: z.enum(['regular', 'supplementary', 'improvement', 'condonation']).optional(),
    studentIds: z.array(objectIdSchema).optional(),
    programmeId: optionalObjectId,
    departmentId: optionalObjectId,
    dueDate: z
      .string()
      .trim()
      .refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid dueDate format')
      .optional(),
  })
  .strict();

export const examFeeWaiverSchema = z
  .object({
    registrationId: optionalObjectId,
    examSessionId: objectIdSchema,
    studentId: objectIdSchema,
    waiverAmount: z.coerce.number().min(0).optional(),
    fullWaiver: z.boolean().default(false),
    zeroChargeAuthorized: z.boolean().default(false),
    reason: z.string().trim().min(5, 'Reason is required for waiver/exemption').max(400),
  })
  .strict();

// ─── Timetable ──────────────────────────────────────────────────────────────

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export const createTimetableDraftSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: objectIdSchema,
    courseId: objectIdSchema,
    date: z.string().trim().min(8),
    startTime: z.string().regex(timePattern, 'startTime must be HH:MM (24h)'),
    endTime: z.string().regex(timePattern, 'endTime must be HH:MM (24h)'),
    roomId: optionalObjectId,
    venue: z.string().trim().max(120).optional(),
    invigilatorIds: z.array(objectIdSchema).default([]),
    scheduleGroup: z.string().trim().max(40).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.endTime <= v.startTime) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endTime'],
        message: 'endTime must be strictly after startTime',
      });
    }
  });

export const autoGenerateTimetableSchema = z
  .object({
    examSessionId: objectIdSchema,
    startDate: z.string().trim().optional(),
    slots: z
      .array(
        z.object({
          startTime: z.string().regex(timePattern),
          endTime: z.string().regex(timePattern),
        }),
      )
      .default([
        { startTime: '09:30', endTime: '12:30' },
        { startTime: '14:00', endTime: '17:00' },
      ]),
    skipWeekends: z.boolean().default(true),
    courseIds: z.array(objectIdSchema).optional(),
    roomIds: z.array(objectIdSchema).optional(),
  })
  .strict();

export const reviseTimetableSchema = z
  .object({
    date: z.string().trim().min(8).optional(),
    startTime: z.string().regex(timePattern).optional(),
    endTime: z.string().regex(timePattern).optional(),
    roomId: optionalObjectId,
    venue: z.string().trim().max(120).optional(),
    invigilatorIds: z.array(objectIdSchema).optional(),
    scheduleGroup: z.string().trim().max(40).optional(),
    reason: z.string().trim().min(5, 'Revision reason is required').max(400),
    notifyStudents: z.boolean().default(true),
  })
  .strict();

export const cancelTimetableSchema = z
  .object({
    reason: z.string().trim().min(5, 'Cancellation reason is required').max(400),
    notifyStudents: z.boolean().default(true),
  })
  .strict();

// ═══ Phase 3 Schemas: Centres, Seating, Invigilation, Hall Tickets, Operations ═══

export const allocateSessionCentresSchema = z
  .object({
    examSessionId: objectIdSchema,
    centreTemplateId: optionalObjectId,
    allocations: z
      .array(
        z.object({
          examRoomId: objectIdSchema,
          allocatedCapacity: z.number().int().min(1).max(2000).optional(),
          invigilatorsRequired: z.number().int().min(0).max(20).optional(),
          accessible: z.boolean().optional(),
          accessibilityNotes: z.string().trim().max(300).optional(),
        }),
      )
      .max(200)
      .optional(),
  })
  .strict();

export const generateSeatingSchema = z
  .object({
    examSessionId: objectIdSchema,
    examScheduleId: objectIdSchema,
    roomIds: z.array(objectIdSchema).max(200).optional(),
    respectAccommodations: z.boolean().default(true),
  })
  .strict();

export const swapSeatsSchema = z
  .object({
    fromPlanId: objectIdSchema,
    fromSeatNumber: z.string().trim().min(1).max(30),
    toPlanId: objectIdSchema,
    toSeatNumber: z.string().trim().min(1).max(30),
    reason: z.string().trim().min(3, 'Swap reason is required').max(300),
  })
  .strict();

export const generateInvigilationSchema = z
  .object({
    examSessionId: objectIdSchema,
    examScheduleId: objectIdSchema,
    maxDutiesPerFaculty: z.number().int().min(1).max(20).default(4),
  })
  .strict();

export const assignOrReplaceDutySchema = z
  .object({
    examScheduleId: objectIdSchema,
    roomName: z.string().trim().min(1).max(120),
    oldFacultyId: optionalObjectId,
    newFacultyId: objectIdSchema,
    role: z.enum(['chief', 'assistant', 'flying_squad']).default('assistant'),
    reason: z.string().trim().min(3, 'Assignment/replacement reason is required').max(300),
  })
  .strict();

export const publishInvigilationSchema = z
  .object({
    notifyFaculty: z.boolean().default(true),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const generateHallTicketsPhase3Schema = z
  .object({
    examSessionId: objectIdSchema,
    studentIds: z.array(objectIdSchema).max(2000).optional(),
    issueImmediately: z.boolean().default(false),
  })
  .strict();

export const issueHallTicketsSchema = z
  .object({
    examSessionId: objectIdSchema,
    ticketIds: z.array(objectIdSchema).max(2000).optional(),
  })
  .strict();

export const hallTicketReasonSchema = z
  .object({
    reason: z.string().trim().min(3, 'Reason is required').max(500),
  })
  .strict();

export const saveAttendanceSchema = z
  .object({
    examScheduleId: objectIdSchema,
    entries: z
      .array(
        z.object({
          studentId: objectIdSchema,
          status: z.enum(['present', 'absent', 'malpractice', 'withheld', 'excused']),
          remarks: z.string().trim().max(300).optional(),
        }),
      )
      .min(1)
      .max(2000),
  })
  .strict();

export const finalizeAttendanceSchema = z
  .object({
    examScheduleId: objectIdSchema,
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const correctAttendanceSchema = z
  .object({
    studentId: objectIdSchema,
    toStatus: z.enum(['present', 'absent', 'malpractice', 'withheld', 'excused']),
    reason: z.string().trim().min(3, 'Correction reason is required').max(500),
  })
  .strict();

export const reportIncidentSchema = z
  .object({
    examSessionId: objectIdSchema,
    examScheduleId: objectIdSchema,
    studentId: objectIdSchema,
    roomName: z.string().trim().max(120).optional(),
    severity: z.enum(['low', 'medium', 'high', 'critical']).default('medium'),
    category: z.enum(['impersonation', 'copying', 'electronic_device', 'disturbance', 'other']),
    description: z.string().trim().min(5, 'Incident description is required').max(2000),
    seizedItems: z.string().trim().max(500).optional(),
  })
  .strict();

export const reviewIncidentSchema = z
  .object({
    status: z.enum(['under_review', 'resolved', 'dismissed']),
    committeeDecision: z.string().trim().max(2000).optional(),
    actionRecommended: z.enum(['none', 'warning', 'refer_to_committee']).default('none'),
  })
  .strict();

export const issueBookletBundleSchema = z
  .object({
    examSessionId: objectIdSchema,
    examScheduleId: objectIdSchema,
    roomId: optionalObjectId,
    roomName: z.string().trim().min(1).max(120),
    seriesPrefix: z.string().trim().min(1).max(16),
    serialStart: z.number().int().min(1),
    serialEnd: z.number().int().min(1),
  })
  .strict()
  .refine((v) => v.serialEnd >= v.serialStart && v.serialEnd - v.serialStart + 1 <= 2000, {
    message: 'Serial range must be valid (1 to 2000 booklets per bundle)',
  });

export const recordBookletUsageSchema = z
  .object({
    serialNumbers: z.array(z.number().int().min(1)).min(1).max(500),
    status: z.enum(['issued', 'returned', 'damaged', 'missing']),
    studentId: optionalObjectId,
    remarks: z.string().trim().max(300).optional(),
  })
  .strict();

export const reconcileBookletSchema = z
  .object({
    reconciliationNotes: z.string().trim().max(500).optional(),
  })
  .strict();

export const createAccommodationSchema = z
  .object({
    examSessionId: objectIdSchema,
    studentId: objectIdSchema,
    arrangementType: z.enum(['scribe', 'extra_time_minutes', 'ground_floor_room', 'enlarged_print', 'separate_room', 'assistive_device']),
    extraMinutes: z.number().int().min(0).max(180).optional(),
    scribeName: z.string().trim().max(120).optional(),
    assignedRoomId: optionalObjectId,
    operationalInstructions: z.string().trim().max(500).optional(),
    medicalReferenceCode: z.string().trim().max(100).optional(),
  })
  .strict();

export const decideAccommodationSchema = z
  .object({
    decision: z.enum(['approved', 'rejected']),
    assignedRoomId: optionalObjectId,
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

// ═══ Phase 4 Schemas: Confidential Question Papers, Evaluation & Marks ═══

export const createQuestionPaperVaultSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
    semesterId: optionalObjectId,
    questionPaperSchemaId: optionalObjectId,
    title: z.string().trim().min(3).max(200),
    setCode: z.string().trim().min(1).max(16).default('A'),
    maxMarks: z.number().min(1).max(1000).optional(),
    durationMinutes: z.number().int().min(15).max(480).optional(),
    setterEvaluatorId: optionalObjectId,
    setterFacultyId: optionalObjectId,
    setterUserId: optionalObjectId,
    setterName: z.string().trim().max(120).optional(),
    scrutinyReviewerUserId: optionalObjectId,
    scrutinyReviewerFacultyId: optionalObjectId,
    scrutinyReviewerName: z.string().trim().max(120).optional(),
    confidentialNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const qpRemarksSchema = z
  .object({
    remarks: z.string().trim().max(1000).optional(),
  })
  .strict();

export const scrutinizeQuestionPaperSchema = z
  .object({
    decision: z.enum(['approve', 'request_changes']),
    remarks: z.string().trim().min(3, 'Scrutiny remarks required').max(1000),
  })
  .strict();

export const moderateQuestionPaperSchema = z
  .object({
    remarks: z.string().trim().min(3, 'Moderation remarks required').max(1000),
  })
  .strict();

const validIsoDate = z.string().trim().refine((v) => !Number.isNaN(Date.parse(v)), { message: 'Must be a valid date string' });

export const releaseQuestionPaperSchema = z
  .object({
    releaseWindowEnd: validIsoDate.optional(),
    emergencyReplace: z.boolean().default(false),
    emergencyReason: z.string().trim().max(500).optional(),
  })
  .strict();

export const generateScriptsSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: optionalObjectId,
  })
  .strict();

export const allocateEvaluatorBundleSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
    evaluatorId: objectIdSchema,
    bundleCode: z.string().trim().max(32).optional(),
    maxScripts: z.number().int().min(1).max(500).optional(),
    workloadCap: z.number().int().min(1).max(1000).default(200),
    dueDate: validIsoDate.optional(),
    overrideConflict: z.boolean().default(false),
    overrideReason: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const enterMarksBatchSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
    rows: z
      .array(
        z.object({
          scriptId: optionalObjectId,
          dummyCode: z.string().trim().max(40).optional(),
          studentId: optionalObjectId,
          markStatus: z.enum(['present', 'absent', 'withheld', 'malpractice', 'not_entered']).default('present'),
          marksObtained: z.number().min(0).max(1000).optional(),
          remarks: z.string().trim().max(300).optional(),
        }),
      )
      .min(1)
      .max(1000),
  })
  .strict();

export const verifyMarksBatchSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
    markIds: z.array(objectIdSchema).max(1000).optional(),
  })
  .strict();

export const moderateMarksBatchSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
    markIds: z.array(objectIdSchema).max(1000).optional(),
    graceDelta: z.number().min(-100).max(100).optional(),
    setModeratedMarks: z.number().min(0).max(1000).optional(),
    reason: z.string().trim().min(3, 'Moderation reason is required').max(500),
  })
  .strict();

export const lockCourseMarksSchema = z
  .object({
    examSessionId: objectIdSchema,
    courseId: objectIdSchema,
  })
  .strict();

export const unlockOrCorrectMarkSchema = z
  .object({
    action: z.enum(['unlock', 'correct']),
    reason: z.string().trim().min(5, 'Audit reason (>= 5 chars) is required').max(500),
    marksObtained: z.number().min(0).max(1000).optional(),
    markStatus: z.enum(['present', 'absent', 'withheld', 'malpractice', 'not_entered']).optional(),
    remarks: z.string().trim().max(300).optional(),
  })
  .strict();

export const listQuestionPapersQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    courseId: optionalObjectId,
    status: z.enum(['draft', 'submitted', 'scrutiny_requested', 'scrutiny_approved', 'moderated', 'approved', 'released', 'archived']).optional(),
  })
  .strict();

export const listScriptsQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    courseId: optionalObjectId,
    evaluationStatus: z.enum(['unassigned', 'assigned', 'marks_entered', 'verified', 'moderated', 'locked']).optional(),
    assignedEvaluatorId: optionalObjectId,
  })
  .strict();

export const listAllocationsQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    courseId: optionalObjectId,
    evaluatorId: optionalObjectId,
  })
  .strict();

export const listMyScriptsQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    courseId: optionalObjectId,
    bundleCode: z.string().trim().max(40).optional(),
  })
  .strict();

export const listSessionMarksQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    courseId: optionalObjectId,
    verificationStatus: z.enum(['draft', 'submitted', 'verified', 'moderated', 'locked']).optional(),
  })
  .strict();

// ═══ Phase 5: Results Management, Approval Hierarchy & ResultVersion ═══

export const previewSessionResultsSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
    courseId: optionalObjectId,
    studentIds: z.array(objectIdSchema).max(1000).optional(),
    allowSubmittedMarks: z.boolean().optional(),
  })
  .strict();

export const computeSessionResultsSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
    studentIds: z.array(objectIdSchema).max(1000).optional(),
  })
  .strict();

export const deptVerifyResultsSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
    studentIds: z.array(objectIdSchema).max(1000).optional(),
    remarks: z.string().trim().max(300).optional(),
  })
  .strict();

export const boardReviewResultsSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
    studentIds: z.array(objectIdSchema).max(1000).optional(),
    boardDecision: z.string().trim().max(300).optional(),
  })
  .strict();

export const approveOrPublishResultsSchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
    studentIds: z.array(objectIdSchema).max(1000).optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const correctPublishedResultSchema = z
  .object({
    reason: z.string().trim().min(10, 'Correction reason must be at least 10 characters').max(500),
    markAdjustments: z
      .array(
        z
          .object({
            courseId: objectIdSchema,
            externalMarks: z.number().finite().min(0).max(2000).optional(),
            markStatus: z.enum(['present', 'absent', 'withheld', 'malpractice']).optional(),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const listSessionResultsQuerySchema = z
  .object({
    examSessionId: optionalObjectId,
    semesterId: optionalObjectId,
    status: z.enum(['draft', 'computed', 'dept_verified', 'board_review', 'approved', 'published']).optional(),
    studentId: optionalObjectId,
    page: z.coerce.number().int().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strict();

export const resultAnalyticsQuerySchema = z
  .object({
    examSessionId: objectIdSchema,
    semesterId: optionalObjectId,
  })
  .strict();



