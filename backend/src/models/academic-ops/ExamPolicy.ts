import { Schema, model, Document, Types } from 'mongoose';
import type { GradeBasis, GradeScheme, IGradeBand } from './GradeTemplate';

export type PolicyExamType =
  | 'regular'
  | 'supplementary'
  | 'improvement'
  | 'mid'
  | 'internal'
  | 'practical'
  | 'all';

export type ExamPolicyFamilyStatus = 'draft' | 'active' | 'retired';
export type ExamPolicyVersionStatus = 'draft' | 'published' | 'superseded';

export interface IGradeTemplateSnapshot {
  templateId: Types.ObjectId;
  name: string;
  scheme: GradeScheme;
  basis: GradeBasis;
  maxMarks?: number;
  bands: IGradeBand[];
}

export interface IExamPolicyFeeConfig {
  feeCategoryCode?: string;
  feeStructureRef?: string;
  regularFeeAmount: number;
  supplementaryFeePerCourse: number;
  improvementFeePerCourse: number;
  practicalFeePerCourse?: number;
  condonationFeeAmount?: number;
  lateFeeAmount: number;
  feeBasis?: 'flat' | 'per_course' | 'mixed';
  waiverSupported: boolean;
}

export interface IExamPolicy extends Document {
  collegeId: Types.ObjectId;
  code: string;
  name: string;
  description?: string;
  regulationId?: Types.ObjectId;
  programmeId?: Types.ObjectId;
  departmentId?: Types.ObjectId;
  examType: PolicyExamType;
  effectiveFromAcademicYearId?: Types.ObjectId;
  effectiveToAcademicYearId?: Types.ObjectId;
  latestVersion: number;
  activeVersionId?: Types.ObjectId;
  status: ExamPolicyFamilyStatus;
  isDemoPolicy: boolean;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export interface IExamPolicyVersion extends Document {
  collegeId: Types.ObjectId;
  policyId: Types.ObjectId;
  version: number;
  status: ExamPolicyVersionStatus;
  effectiveFrom?: Date;
  effectiveTo?: Date;
  summary?: string;
  // Grading
  gradeTemplateId?: Types.ObjectId;
  gradeTemplateSnapshot?: IGradeTemplateSnapshot;
  fractionalMarksRule: 'nearest' | 'ceiling' | 'floor' | 'exact';
  roundingPrecision: number;
  maxMarks: number;
  internalWeightage: number;
  externalWeightage: number;
  practicalWeightage: number;
  internalMinPercent: number;
  externalMinPercent: number;
  overallMinPercent: number;
  isIncompleteGrading: boolean;
  // Eligibility
  attendanceThreshold: number;
  condonationThreshold: number;
  feeClearanceRequired: boolean;
  academicEligibilityRequired: boolean;
  missingDataPolicy: 'pending_verification' | 'block';
  allowApprovedExceptions: boolean;
  // Attempts
  allowSupplementary: boolean;
  allowImprovement: boolean;
  maxAttempts: number;
  attemptSelection: 'best' | 'latest';
  failedCreditTreatment: 'include_zero_gp' | 'exclude_denominator';
  excludeAuditCredits: boolean;
  // Additional Rules
  graceMarksEnabled: boolean;
  maxGraceMarks: number;
  moderationEnabled: boolean;
  maxModerationPercent: number;
  promotionMinCreditsPercent: number;
  maxBacklogsForPromotion: number;
  detentionEnabled: boolean;
  feeConfig: IExamPolicyFeeConfig;
  approvalHierarchy: string[];
  publishedAt?: Date;
  publishedBy?: Types.ObjectId;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Approved DEMO policy values (distinct from any official university regulation).
 * Admins and controllers can apply or customise every field freely.
 */
export const DEMO_EXAM_POLICY_DEFAULTS = {
  fractionalMarksRule: 'nearest' as const,
  roundingPrecision: 2,
  maxMarks: 100,
  internalWeightage: 30,
  externalWeightage: 70,
  practicalWeightage: 0,
  internalMinPercent: 0,
  externalMinPercent: 35,
  overallMinPercent: 40,
  attendanceThreshold: 75,
  condonationThreshold: 65,
  feeClearanceRequired: true,
  academicEligibilityRequired: true,
  missingDataPolicy: 'pending_verification' as const,
  allowApprovedExceptions: true,
  allowSupplementary: true,
  allowImprovement: true,
  maxAttempts: 5,
  attemptSelection: 'best' as const,
  failedCreditTreatment: 'include_zero_gp' as const,
  excludeAuditCredits: true,
  graceMarksEnabled: false,
  maxGraceMarks: 0,
  moderationEnabled: false,
  maxModerationPercent: 0,
  promotionMinCreditsPercent: 50,
  maxBacklogsForPromotion: 4,
  detentionEnabled: true,
  feeConfig: {
    regularFeeAmount: 1500,
    supplementaryFeePerCourse: 500,
    improvementFeePerCourse: 750,
    practicalFeePerCourse: 250,
    condonationFeeAmount: 500,
    lateFeeAmount: 300,
    feeBasis: 'flat' as const,
    waiverSupported: true,
  },
  approvalHierarchy: ['board_review', 'principal_approval', 'published'],
};

const gradeSnapshotBandSchema = new Schema(
  {
    letter: { type: String, required: true, trim: true },
    minValue: { type: Number, required: true },
    gradePoint: { type: Number, min: 0, max: 10 },
    remark: { type: String, trim: true },
  },
  { _id: false },
);

const gradeTemplateSnapshotSchema = new Schema<IGradeTemplateSnapshot>(
  {
    templateId: { type: Schema.Types.ObjectId, required: true },
    name: { type: String, required: true, trim: true },
    scheme: { type: String, enum: ['absolute', 'relative'], required: true },
    basis: { type: String, enum: ['marks', 'percentage'], required: true },
    maxMarks: { type: Number },
    bands: { type: [gradeSnapshotBandSchema], default: [] },
  },
  { _id: false },
);

const policySchema = new Schema<IExamPolicy>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    regulationId: { type: Schema.Types.ObjectId, ref: 'Regulation' },
    programmeId: { type: Schema.Types.ObjectId, ref: 'Programme' },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
    examType: {
      type: String,
      enum: ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical', 'all'],
      default: 'regular',
    },
    effectiveFromAcademicYearId: { type: Schema.Types.ObjectId, ref: 'AcademicYear' },
    effectiveToAcademicYearId: { type: Schema.Types.ObjectId, ref: 'AcademicYear' },
    latestVersion: { type: Number, required: true, default: 1, min: 1 },
    activeVersionId: { type: Schema.Types.ObjectId, ref: 'ExamPolicyVersion' },
    status: { type: String, enum: ['draft', 'active', 'retired'], default: 'draft' },
    isDemoPolicy: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

policySchema.index({ collegeId: 1, code: 1 }, { unique: true });
policySchema.index({ collegeId: 1, regulationId: 1, programmeId: 1, examType: 1 });

const versionSchema = new Schema<IExamPolicyVersion>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    policyId: { type: Schema.Types.ObjectId, ref: 'ExamPolicy', required: true },
    version: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['draft', 'published', 'superseded'], default: 'draft' },
    effectiveFrom: { type: Date },
    effectiveTo: { type: Date },
    summary: { type: String, trim: true },
    gradeTemplateId: { type: Schema.Types.ObjectId, ref: 'GradeTemplate' },
    gradeTemplateSnapshot: { type: gradeTemplateSnapshotSchema },
    fractionalMarksRule: { type: String, enum: ['nearest', 'ceiling', 'floor', 'exact'], default: 'nearest' },
    roundingPrecision: { type: Number, default: 2, min: 0, max: 4 },
    maxMarks: { type: Number, default: 100, min: 1 },
    internalWeightage: { type: Number, default: 30, min: 0, max: 100 },
    externalWeightage: { type: Number, default: 70, min: 0, max: 100 },
    practicalWeightage: { type: Number, default: 0, min: 0, max: 100 },
    internalMinPercent: { type: Number, default: 0, min: 0, max: 100 },
    externalMinPercent: { type: Number, default: 35, min: 0, max: 100 },
    overallMinPercent: { type: Number, default: 40, min: 0, max: 100 },
    isIncompleteGrading: { type: Boolean, default: true },
    attendanceThreshold: { type: Number, default: 75, min: 0, max: 100 },
    condonationThreshold: { type: Number, default: 65, min: 0, max: 100 },
    feeClearanceRequired: { type: Boolean, default: true },
    academicEligibilityRequired: { type: Boolean, default: true },
    missingDataPolicy: { type: String, enum: ['pending_verification', 'block'], default: 'pending_verification' },
    allowApprovedExceptions: { type: Boolean, default: true },
    allowSupplementary: { type: Boolean, default: true },
    allowImprovement: { type: Boolean, default: true },
    maxAttempts: { type: Number, default: 5, min: 1, max: 20 },
    attemptSelection: { type: String, enum: ['best', 'latest'], default: 'best' },
    failedCreditTreatment: { type: String, enum: ['include_zero_gp', 'exclude_denominator'], default: 'include_zero_gp' },
    excludeAuditCredits: { type: Boolean, default: true },
    graceMarksEnabled: { type: Boolean, default: false },
    maxGraceMarks: { type: Number, default: 0, min: 0, max: 25 },
    moderationEnabled: { type: Boolean, default: false },
    maxModerationPercent: { type: Number, default: 0, min: 0, max: 25 },
    promotionMinCreditsPercent: { type: Number, default: 50, min: 0, max: 100 },
    maxBacklogsForPromotion: { type: Number, default: 4, min: 0, max: 50 },
    detentionEnabled: { type: Boolean, default: true },
    feeConfig: {
      feeCategoryCode: { type: String, trim: true },
      feeStructureRef: { type: String, trim: true },
      regularFeeAmount: { type: Number, default: 1500, min: 0 },
      supplementaryFeePerCourse: { type: Number, default: 500, min: 0 },
      improvementFeePerCourse: { type: Number, default: 750, min: 0 },
      practicalFeePerCourse: { type: Number, min: 0 },
      condonationFeeAmount: { type: Number, min: 0 },
      lateFeeAmount: { type: Number, default: 300, min: 0 },
      feeBasis: { type: String, enum: ['flat', 'per_course', 'mixed'] },
      waiverSupported: { type: Boolean, default: true },
    },
    approvalHierarchy: { type: [String], default: ['board_review', 'principal_approval', 'published'] },
    publishedAt: { type: Date },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

versionSchema.index({ collegeId: 1, policyId: 1, version: 1 }, { unique: true });
versionSchema.index({ collegeId: 1, gradeTemplateId: 1, status: 1 });

export const ExamPolicy = model<IExamPolicy>('ExamPolicy', policySchema);
export const ExamPolicyVersion = model<IExamPolicyVersion>('ExamPolicyVersion', versionSchema);
