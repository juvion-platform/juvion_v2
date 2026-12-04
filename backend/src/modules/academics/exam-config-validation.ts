import { z } from 'zod';
import { DEMO_EXAM_POLICY_DEFAULTS } from '../../models/academic-ops/ExamPolicy';

export const objectIdSchema = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid identifier');

const optionalObjectId = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  objectIdSchema.optional(),
);

const optionalUrlSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z
    .string()
    .trim()
    .url('Enter a valid http/https URL')
    .refine((u) => /^https?:\/\//i.test(u), 'URL must use http:// or https://')
    .optional(),
);

const optionalEmailSchema = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().email('Enter a valid email address').optional(),
);

const dateInputSchema = z.union([z.string().min(1), z.date()]).transform((v) => {
  const d = v instanceof Date ? v : new Date(v);
  return d;
}).refine((d) => !Number.isNaN(d.getTime()), 'Invalid date');

const optionalDateInputSchema = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  dateInputSchema.optional(),
);

// ─── 1. ExamRoom ─────────────────────────────────────────────────────────

const examRoomBase = z.object({
  code: z.string().trim().min(1, 'Room code is required').max(40),
  name: z.string().trim().min(1, 'Room name is required').max(120),
  building: z.string().trim().max(80).optional(),
  floor: z.coerce.number().int().min(-5).max(100).optional(),
  capacity: z.coerce.number().int().min(1, 'Capacity must be at least 1').max(2000),
  layout: z
    .object({
      rows: z.coerce.number().int().min(1).max(200),
      cols: z.coerce.number().int().min(1).max(200),
    })
    .optional(),
  approvedFor: z.array(z.string().trim().min(1)).default([]),
  status: z.enum(['active', 'inactive', 'maintenance']).default('active'),
});

export const createExamRoomSchema = examRoomBase.superRefine((v, ctx) => {
  if (v.layout && v.layout.rows * v.layout.cols < v.capacity) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['layout'],
      message: 'Grid seats (rows × cols) must be at least equal to room capacity',
    });
  }
});

export const updateExamRoomSchema = examRoomBase.partial().superRefine((v, ctx) => {
  if (v.layout && typeof v.capacity === 'number' && v.layout.rows * v.layout.cols < v.capacity) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['layout'],
      message: 'Grid seats (rows × cols) must be at least equal to room capacity',
    });
  }
});

// ─── 2. Evaluator ────────────────────────────────────────────────────────

const evaluatorBase = z.object({
  kind: z.enum(['internal', 'external', 'cross_college']),
  personId: optionalObjectId,
  name: z.string().trim().min(1, 'Evaluator name is required').max(120),
  email: optionalEmailSchema,
  phone: z.string().trim().max(30).optional(),
  designation: z.string().trim().max(80).optional(),
  externalInstitution: z.string().trim().max(160).optional(),
  subjectsApproved: z.array(z.string().trim().min(1)).default([]),
  honorariumPerScript: z.coerce.number().min(0).max(50000).optional(),
  status: z.enum(['active', 'inactive', 'suspended']).default('active'),
});

export const createEvaluatorSchema = evaluatorBase.superRefine((v, ctx) => {
  if ((v.kind === 'external' || v.kind === 'cross_college') && !v.externalInstitution?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['externalInstitution'],
      message: 'External / cross-college evaluators must specify their institution',
    });
  }
});

export const updateEvaluatorSchema = evaluatorBase.partial();

// ─── 3. GradeTemplate ────────────────────────────────────────────────────

const gradeBandSchema = z.object({
  letter: z.string().trim().min(1, 'Grade letter is required').max(10),
  minValue: z.coerce.number().min(0, 'Minimum value cannot be negative'),
  gradePoint: z.coerce.number().min(0).max(10).optional(),
  remark: z.string().trim().max(60).optional(),
});

const FAIL_GRADE_PATTERN = /^(F|FAIL|U|AB|ABSENT|W)$/i;

function validateGradeBands(
  v: {
    scheme?: string;
    basis?: string;
    maxMarks?: number;
    bands?: Array<{ letter: string; minValue: number; gradePoint?: number; remark?: string }>;
  },
  ctx: z.RefinementCtx,
) {
  if (v.basis === 'marks' && (!v.maxMarks || v.maxMarks <= 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxMarks'],
      message: 'maxMarks is required when grading basis is marks',
    });
  }
  const bands = v.bands ?? [];
  const seenLetters = new Set<string>();
  const seenMins = new Set<number>();
  bands.forEach((b, i) => {
    const key = b.letter.toUpperCase();
    if (seenLetters.has(key)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bands', i, 'letter'],
        message: `Duplicate grade letter "${b.letter}"`,
      });
    }
    seenLetters.add(key);

    if (seenMins.has(b.minValue)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bands', i, 'minValue'],
        message: `Duplicate cutoff threshold (${b.minValue})`,
      });
    }
    seenMins.add(b.minValue);

    if (v.basis === 'percentage' && b.minValue > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bands', i, 'minValue'],
        message: 'Percentage cutoff cannot exceed 100',
      });
    }
    if (v.basis === 'marks' && v.maxMarks && b.minValue > v.maxMarks) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bands', i, 'minValue'],
        message: `Marks cutoff cannot exceed maxMarks (${v.maxMarks})`,
      });
    }
    if (FAIL_GRADE_PATTERN.test(b.letter.trim()) && b.gradePoint !== undefined && b.gradePoint > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bands', i, 'gradePoint'],
        message: `Fail grade "${b.letter}" must have 0 grade points`,
      });
    }
  });

  if (bands.length > 1) {
    const sorted = bands
      .map((b, origIdx) => ({ ...b, origIdx, isFail: FAIL_GRADE_PATTERN.test(b.letter.trim()) }))
      .sort((a, b) => b.minValue - a.minValue);

    const lowestPassing = sorted.filter((b) => !b.isFail);
    const minPassValue = lowestPassing.length > 0 ? lowestPassing[lowestPassing.length - 1]!.minValue : Infinity;

    for (let idx = 0; idx < sorted.length; idx++) {
      const cur = sorted[idx]!;
      if (cur.isFail && cur.minValue >= minPassValue) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['bands', cur.origIdx, 'minValue'],
          message: `Fail grade "${cur.letter}" cutoff must be strictly lower than all passing grades`,
        });
      }
      if (idx > 0) {
        const higher = sorted[idx - 1]!;
        if (higher.gradePoint !== undefined && cur.gradePoint !== undefined && cur.gradePoint > higher.gradePoint) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['bands', cur.origIdx, 'gradePoint'],
            message: `Band "${cur.letter}" (${cur.minValue}) cannot have higher grade points (${cur.gradePoint}) than "${higher.letter}" (${higher.gradePoint})`,
          });
        }
      }
    }
  }
}

const gradeTemplateBase = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(120),
  scheme: z.enum(['absolute', 'relative']),
  basis: z.enum(['marks', 'percentage']),
  maxMarks: z.coerce.number().min(1).max(2000).optional(),
  bands: z.array(gradeBandSchema).min(1, 'At least one grade band is required').max(30),
  programmeId: optionalObjectId,
  regulationId: optionalObjectId,
  status: z.enum(['active', 'inactive']).default('active'),
  description: z.string().trim().max(400).optional(),
});

export const createGradeTemplateSchema = gradeTemplateBase.superRefine(validateGradeBands);
export const updateGradeTemplateSchema = gradeTemplateBase.partial().superRefine((v, ctx) => {
  if (v.bands && v.bands.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['bands'],
      message: 'At least one grade band is required',
    });
  }
  validateGradeBands(v, ctx);
});

// ─── 4. ExamCentreTemplate ───────────────────────────────────────────────

const centreRoomAllocSchema = z.object({
  examRoomId: objectIdSchema,
  invigilatorCount: z.coerce.number().int().min(0).max(50),
  capacityOverride: z.coerce.number().int().min(1).max(2000).optional(),
});

const centreTemplateBase = z.object({
  code: z.string().trim().min(1, 'Template code is required').max(40),
  name: z.string().trim().min(1, 'Template name is required').max(120),
  description: z.string().trim().max(400).optional(),
  rooms: z.array(centreRoomAllocSchema).default([]),
  defaultDurationMinutes: z.coerce.number().int().min(15).max(480).optional(),
  applicableExamTypes: z.array(z.string().trim().min(1)).default([]),
  status: z.enum(['active', 'inactive']).default('active'),
});

export const createExamCentreTemplateSchema = centreTemplateBase.superRefine((v, ctx) => {
  const seen = new Set<string>();
  v.rooms.forEach((r, idx) => {
    if (seen.has(r.examRoomId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rooms', idx, 'examRoomId'],
        message: 'Duplicate room allocation in centre template',
      });
    }
    seen.add(r.examRoomId);
  });
});

export const updateExamCentreTemplateSchema = centreTemplateBase.partial().superRefine((v, ctx) => {
  if (!v.rooms) return;
  const seen = new Set<string>();
  v.rooms.forEach((r, idx) => {
    if (seen.has(r.examRoomId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rooms', idx, 'examRoomId'],
        message: 'Duplicate room allocation in centre template',
      });
    }
    seen.add(r.examRoomId);
  });
});

// ─── 5. QuestionPaperSchema ──────────────────────────────────────────────

const paperSectionSchema = z.object({
  name: z.string().trim().min(1, 'Section name is required').max(40),
  questionCount: z.coerce.number().int().min(1).max(200),
  marksPerQuestion: z.coerce.number().min(0).max(200),
  internalChoice: z.boolean().default(false),
  rubricTag: z.string().trim().max(60).optional(),
});

const questionPaperBase = z.object({
  name: z.string().trim().min(1, 'Blueprint name is required').max(120),
  examType: z.string().trim().min(1, 'Exam type is required').max(40),
  programmeId: optionalObjectId,
  regulationId: optionalObjectId,
  courseId: optionalObjectId,
  sections: z.array(paperSectionSchema).min(1, 'At least one section is required').max(20),
  totalMarks: z.coerce.number().min(1, 'Total marks must be at least 1').max(1000),
  durationMinutes: z.coerce.number().int().min(15, 'Duration must be at least 15 minutes').max(480),
  generalInstructions: z.string().trim().max(2000).optional(),
  status: z.enum(['draft', 'approved', 'archived']).default('draft'),
});

function validatePaperMarks(
  v: { sections?: Array<{ questionCount: number; marksPerQuestion: number }>; totalMarks?: number },
  ctx: z.RefinementCtx,
) {
  if (v.sections && typeof v.totalMarks === 'number') {
    const sum = v.sections.reduce((acc, s) => acc + s.questionCount * s.marksPerQuestion, 0);
    if (Math.abs(sum - v.totalMarks) > 0.001) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['totalMarks'],
        message: `Section total marks (${sum}) must match totalMarks (${v.totalMarks})`,
      });
    }
  }
}

export const createQuestionPaperSchema = questionPaperBase.superRefine(validatePaperMarks);
export const updateQuestionPaperSchema = questionPaperBase.partial().superRefine(validatePaperMarks);

// ─── 6. SignatureType ────────────────────────────────────────────────────

const signatureVersionSchema = z.object({
  versionNumber: z.coerce.number().int().min(1),
  holderName: z.string().trim().min(1, 'Holder name is required').max(120),
  holderDesignation: z.string().trim().min(1, 'Holder designation is required').max(120),
  imageUrl: z.string().trim().min(1, 'Asset / metadata reference is required').max(500),
  validFrom: dateInputSchema,
  validUntil: optionalDateInputSchema,
  status: z.enum(['active', 'retired']).default('active'),
}).superRefine((v, ctx) => {
  if (v.validUntil && v.validUntil < v.validFrom) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['validUntil'],
      message: 'validUntil must be on or after validFrom',
    });
  }
});

function validateSignatureVersions(
  v: { versions?: Array<{ versionNumber: number }> },
  ctx: z.RefinementCtx,
) {
  if (!v.versions) return;
  const nums = new Set<number>();
  v.versions.forEach((ver, idx) => {
    if (nums.has(ver.versionNumber)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['versions', idx, 'versionNumber'],
        message: `Duplicate version number ${ver.versionNumber}`,
      });
    }
    nums.add(ver.versionNumber);
  });
}

const signatureTypeBase = z.object({
  role: z.string().trim().min(1, 'Role key is required').max(60),
  label: z.string().trim().min(1, 'Display label is required').max(120),
  versions: z.array(signatureVersionSchema).min(1, 'Add at least one signature version').max(50),
});

export const createSignatureTypeSchema = signatureTypeBase.superRefine(validateSignatureVersions);
export const updateSignatureTypeSchema = signatureTypeBase.partial().superRefine(validateSignatureVersions);

// ─── 7. MoocSubject ──────────────────────────────────────────────────────

const moocSubjectBase = z.object({
  code: z.string().trim().min(1, 'MOOC code is required').max(40),
  title: z.string().trim().min(1, 'Title is required').max(160),
  provider: z.enum(['NPTEL', 'SWAYAM', 'Coursera', 'edX', 'Udemy', 'other']),
  providerCourseCode: z.string().trim().max(80).optional(),
  providerUrl: optionalUrlSchema,
  credits: z.coerce.number().min(0).max(30),
  durationWeeks: z.coerce.number().int().min(1).max(104).optional(),
  equivalentCourseId: optionalObjectId,
  mentorPersonId: optionalObjectId,
  ugcApprovalRef: z.string().trim().max(120).optional(),
  status: z.enum(['active', 'inactive', 'pending_approval']).default('active'),
});

export const createMoocSubjectSchema = moocSubjectBase;
export const updateMoocSubjectSchema = moocSubjectBase.partial();

// ─── 8. ExamSession (Phase 1) ────────────────────────────────────────────

const sessionExamTypes = z.enum(['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical']);

const examSessionFields = z.object({
  code: z.string().trim().min(2, 'Session code is required').max(40),
  name: z.string().trim().min(2, 'Session name is required').max(160),
  examType: sessionExamTypes,
  academicYearId: objectIdSchema,
  semesterIds: z.array(objectIdSchema).default([]),
  programmeIds: z.array(objectIdSchema).default([]),
  departmentIds: z.array(objectIdSchema).default([]),
  regulationId: optionalObjectId,
  examPolicyId: optionalObjectId,
  examPolicyVersion: z.coerce.number().int().min(1).optional(),
  registrationOpenAt: dateInputSchema,
  registrationCloseAt: dateInputSchema,
  lateRegistrationCloseAt: optionalDateInputSchema,
  examStartDate: dateInputSchema,
  examEndDate: dateInputSchema,
  notes: z.string().trim().max(1000).optional(),
});

function validateSessionDates(
  v: {
    registrationOpenAt?: Date;
    registrationCloseAt?: Date;
    lateRegistrationCloseAt?: Date;
    examStartDate?: Date;
    examEndDate?: Date;
  },
  ctx: z.RefinementCtx,
) {
  if (v.registrationOpenAt && v.registrationCloseAt && v.registrationCloseAt < v.registrationOpenAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['registrationCloseAt'],
      message: 'Registration closing date must be on or after opening date',
    });
  }
  if (v.lateRegistrationCloseAt && v.registrationCloseAt && v.lateRegistrationCloseAt < v.registrationCloseAt) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lateRegistrationCloseAt'],
      message: 'Late registration deadline must be on or after registration close date',
    });
  }
  if (v.examStartDate && v.examEndDate && v.examEndDate < v.examStartDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['examEndDate'],
      message: 'Examination end date must be on or after start date',
    });
  }
  if (v.registrationCloseAt && v.examEndDate && v.registrationCloseAt > v.examEndDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['registrationCloseAt'],
      message: 'Registration cannot close after examinations end',
    });
  }
}

export const createExamSessionSchema = examSessionFields.strict().superRefine(validateSessionDates);
export const updateExamSessionSchema = examSessionFields.partial().strict().superRefine(validateSessionDates);

export const transitionExamSessionSchema = z.object({
  targetStatus: z.enum(['draft', 'registration_open', 'registration_closed', 'active', 'completed', 'archived']),
  reason: z.string().trim().max(400).optional(),
}).strict();

// ─── 9. Versioned ExamPolicy (Phase 1) ───────────────────────────────────

const policyFeeConfigSchema = z.object({
  feeCategoryCode: z.string().trim().max(40).optional(),
  feeStructureRef: z.string().trim().max(80).optional(),
  regularFeeAmount: z.coerce.number().min(0).max(100000).default(DEMO_EXAM_POLICY_DEFAULTS.feeConfig.regularFeeAmount),
  supplementaryFeePerCourse: z.coerce.number().min(0).max(50000).default(DEMO_EXAM_POLICY_DEFAULTS.feeConfig.supplementaryFeePerCourse),
  improvementFeePerCourse: z.coerce.number().min(0).max(50000).default(DEMO_EXAM_POLICY_DEFAULTS.feeConfig.improvementFeePerCourse),
  practicalFeePerCourse: z.coerce.number().min(0).max(50000).optional(),
  condonationFeeAmount: z.coerce.number().min(0).max(50000).optional(),
  lateFeeAmount: z.coerce.number().min(0).max(50000).default(DEMO_EXAM_POLICY_DEFAULTS.feeConfig.lateFeeAmount),
  feeBasis: z.enum(['flat', 'per_course', 'mixed']).optional(),
  waiverSupported: z.boolean().default(true),
});

const policyVersionRulesSchema = z.object({
  effectiveFrom: optionalDateInputSchema,
  effectiveTo: optionalDateInputSchema,
  summary: z.string().trim().max(500).optional(),
  gradeTemplateId: optionalObjectId,
  fractionalMarksRule: z.enum(['nearest', 'ceiling', 'floor', 'exact']).default(DEMO_EXAM_POLICY_DEFAULTS.fractionalMarksRule),
  roundingPrecision: z.coerce.number().int().min(0).max(4).default(DEMO_EXAM_POLICY_DEFAULTS.roundingPrecision),
  maxMarks: z.coerce.number().min(1).max(2000).default(DEMO_EXAM_POLICY_DEFAULTS.maxMarks),
  internalWeightage: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.internalWeightage),
  externalWeightage: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.externalWeightage),
  practicalWeightage: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.practicalWeightage),
  internalMinPercent: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.internalMinPercent),
  externalMinPercent: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.externalMinPercent),
  overallMinPercent: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.overallMinPercent),
  attendanceThreshold: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.attendanceThreshold),
  condonationThreshold: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.condonationThreshold),
  feeClearanceRequired: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.feeClearanceRequired),
  academicEligibilityRequired: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.academicEligibilityRequired),
  missingDataPolicy: z.enum(['pending_verification', 'block']).default(DEMO_EXAM_POLICY_DEFAULTS.missingDataPolicy),
  allowApprovedExceptions: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.allowApprovedExceptions),
  allowSupplementary: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.allowSupplementary),
  allowImprovement: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.allowImprovement),
  maxAttempts: z.coerce.number().int().min(1).max(20).default(DEMO_EXAM_POLICY_DEFAULTS.maxAttempts),
  attemptSelection: z.enum(['best', 'latest']).default(DEMO_EXAM_POLICY_DEFAULTS.attemptSelection),
  failedCreditTreatment: z.enum(['include_zero_gp', 'exclude_denominator']).default(DEMO_EXAM_POLICY_DEFAULTS.failedCreditTreatment),
  excludeAuditCredits: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.excludeAuditCredits),
  graceMarksEnabled: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.graceMarksEnabled),
  maxGraceMarks: z.coerce.number().min(0).max(25).default(DEMO_EXAM_POLICY_DEFAULTS.maxGraceMarks),
  moderationEnabled: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.moderationEnabled),
  maxModerationPercent: z.coerce.number().min(0).max(25).default(DEMO_EXAM_POLICY_DEFAULTS.maxModerationPercent),
  promotionMinCreditsPercent: z.coerce.number().min(0).max(100).default(DEMO_EXAM_POLICY_DEFAULTS.promotionMinCreditsPercent),
  maxBacklogsForPromotion: z.coerce.number().int().min(0).max(50).default(DEMO_EXAM_POLICY_DEFAULTS.maxBacklogsForPromotion),
  detentionEnabled: z.boolean().default(DEMO_EXAM_POLICY_DEFAULTS.detentionEnabled),
  feeConfig: policyFeeConfigSchema.default(DEMO_EXAM_POLICY_DEFAULTS.feeConfig),
  approvalHierarchy: z.array(z.string().trim().min(1)).min(1).default([...DEMO_EXAM_POLICY_DEFAULTS.approvalHierarchy]),
});

function validatePolicyVersionRules(v: Partial<z.infer<typeof policyVersionRulesSchema>>, ctx: z.RefinementCtx) {
  const hasAnyWeight =
    typeof v.internalWeightage === 'number' ||
    typeof v.externalWeightage === 'number' ||
    typeof v.practicalWeightage === 'number';
  if (hasAnyWeight) {
    const iw = v.internalWeightage ?? 0;
    const ew = v.externalWeightage ?? 0;
    const pw = v.practicalWeightage ?? 0;
    if (Math.abs(iw + ew + pw - 100) > 0.001) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['externalWeightage'],
        message: `Marks weightages (internal ${iw}% + external ${ew}% + practical ${pw}%) must total 100%`,
      });
    }
  }
  if (
    typeof v.condonationThreshold === 'number' &&
    typeof v.attendanceThreshold === 'number' &&
    v.condonationThreshold > v.attendanceThreshold
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['condonationThreshold'],
      message: 'Condonation threshold cannot exceed attendance threshold',
    });
  }
  if (v.graceMarksEnabled === false && typeof v.maxGraceMarks === 'number' && v.maxGraceMarks > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxGraceMarks'],
      message: 'maxGraceMarks must be 0 when grace marks are disabled',
    });
  }
  if (v.moderationEnabled === false && typeof v.maxModerationPercent === 'number' && v.maxModerationPercent > 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['maxModerationPercent'],
      message: 'maxModerationPercent must be 0 when moderation is disabled',
    });
  }
  if (v.effectiveFrom && v.effectiveTo && v.effectiveTo < v.effectiveFrom) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['effectiveTo'],
      message: 'Effective end date must be on or after start date',
    });
  }
}

export const createExamPolicySchema = z
  .object({
    code: z.string().trim().min(2, 'Policy code is required').max(40),
    name: z.string().trim().min(2, 'Policy name is required').max(160),
    description: z.string().trim().max(500).optional(),
    regulationId: optionalObjectId,
    programmeId: optionalObjectId,
    departmentId: optionalObjectId,
    examType: z.enum(['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical', 'all']).default('regular'),
    effectiveFromAcademicYearId: optionalObjectId,
    effectiveToAcademicYearId: optionalObjectId,
    isDemoPolicy: z.boolean().default(false),
    initialVersion: policyVersionRulesSchema.optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.initialVersion) validatePolicyVersionRules(v.initialVersion, ctx);
  });

export const updateExamPolicyVersionSchema = policyVersionRulesSchema
  .partial()
  .strict()
  .superRefine(validatePolicyVersionRules);

export const createExamPolicyVersionSchema = z
  .object({
    cloneFromVersionId: optionalObjectId,
    summary: z.string().trim().max(500).optional(),
    overrides: policyVersionRulesSchema.partial().optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.overrides) validatePolicyVersionRules(v.overrides, ctx);
  });

// ─── 10. Dashboard query filters ─────────────────────────────────────────

export const examDashboardQuerySchema = z.object({
  academicYearId: optionalObjectId,
  semesterId: optionalObjectId,
  programmeId: optionalObjectId,
  departmentId: optionalObjectId,
  examSessionId: optionalObjectId,
  examType: z.enum(['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical']).optional(),
  regulationId: optionalObjectId,
});
