import { Schema, model, Document } from 'mongoose';

export type ExamEligibilityState =
  | 'pending_verification'
  | 'eligible'
  | 'conditional'
  | 'approved_exception'
  | 'ineligible';

export interface IEligibilityHistoryEntry {
  status: string;
  isEligible: boolean;
  reasons: string[];
  actorId?: Schema.Types.ObjectId;
  actorName: string;
  at: Date;
  note?: string;
}

export interface IExamRegistration extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId;
  courseOfferingId: Schema.Types.ObjectId;
  courseId?: Schema.Types.ObjectId;
  semesterId: Schema.Types.ObjectId;
  examType: string;
  attemptNumber?: number;
  isEligible: boolean;
  eligibilityStatus?: ExamEligibilityState;
  eligibilityReasons?: string[];
  eligibilityEvaluatedAt?: Date;
  registeredAt: Date;
  registeredBy?: Schema.Types.ObjectId;
  status: string;
  hallTicketNumber?: string;
  feeClearanceStatus?: string;
  attendanceClearance?: boolean;
  examSessionId?: Schema.Types.ObjectId;
  approvedException?: {
    approved: boolean;
    approvedBy?: Schema.Types.ObjectId;
    approvedByName?: string;
    approvedAt?: Date;
    reason?: string;
  };
  feeInvoiceId?: Schema.Types.ObjectId;
  feeWaiver?: {
    requested?: boolean;
    approved?: boolean;
    waiverAmount?: number;
    reason?: string;
    approvedBy?: Schema.Types.ObjectId;
    approvedAt?: Date;
  };
  zeroChargeAuthorized?: boolean;
  cancellation?: {
    cancelledAt: Date;
    cancelledBy: Schema.Types.ObjectId;
    reason: string;
    countsTowardAttemptLimit?: boolean;
  };
  eligibilityHistory?: IEligibilityHistoryEntry[];
}

const eligibilityHistorySchema = new Schema<IEligibilityHistoryEntry>(
  {
    status: { type: String, required: true },
    isEligible: { type: Boolean, required: true },
    reasons: { type: [String], default: [] },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, default: Date.now },
    note: { type: String },
  },
  { _id: false },
);

const schema = new Schema<IExamRegistration>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course' },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  examType: { type: String, enum: ['regular', 'supplementary', 'improvement'], required: true },
  attemptNumber: { type: Number, min: 1 },
  isEligible: { type: Boolean, default: false },
  eligibilityStatus: {
    type: String,
    enum: ['pending_verification', 'eligible', 'conditional', 'approved_exception', 'ineligible'],
    default: 'pending_verification',
  },
  eligibilityReasons: { type: [String], default: [] },
  eligibilityEvaluatedAt: { type: Date },
  registeredAt: { type: Date, default: Date.now },
  registeredBy: { type: Schema.Types.ObjectId, ref: 'User' },
  status: {
    type: String,
    enum: ['registered', 'approved', 'rejected', 'cancelled', 'appeared', 'absent'],
    default: 'registered',
  },
  hallTicketNumber: { type: String },
  feeClearanceStatus: { type: String, enum: ['pending', 'cleared', 'outstanding'], default: 'pending' },
  attendanceClearance: { type: Boolean, default: false },
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
  approvedException: {
    type: {
      approved: { type: Boolean, default: false },
      approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      approvedByName: { type: String },
      approvedAt: { type: Date },
      reason: { type: String },
    },
    _id: false,
  },
  feeInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
  feeWaiver: {
    type: {
      requested: { type: Boolean, default: false },
      approved: { type: Boolean, default: false },
      waiverAmount: { type: Number, min: 0 },
      reason: { type: String },
      approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      approvedAt: { type: Date },
    },
    _id: false,
  },
  zeroChargeAuthorized: { type: Boolean, default: false },
  cancellation: {
    type: {
      cancelledAt: { type: Date },
      cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
      reason: { type: String },
      countsTowardAttemptLimit: { type: Boolean, default: false },
    },
    _id: false,
  },
  eligibilityHistory: { type: [eligibilityHistorySchema], default: [] },
}, { timestamps: true });

schema.index({ collegeId: 1, studentId: 1, semesterId: 1 });
schema.index(
  { collegeId: 1, studentId: 1, courseId: 1, examSessionId: 1 },
  {
    name: 'uniq_college_student_course_session',
    unique: true,
    partialFilterExpression: {
      studentId: { $type: 'objectId' },
      courseId: { $type: 'objectId' },
      examSessionId: { $type: 'objectId' },
    },
  },
);

export const ExamRegistration = model<IExamRegistration>('ExamRegistration', schema);

/**
 * Atomic per-student, per-course attempt reservation counter so concurrent
 * registrations across sessions cannot exceed policy `maxAttempts`.
 */
export interface IExamAttemptCounter extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId;
  courseId: Schema.Types.ObjectId;
  attemptsUsed: number;
  lastSessionId?: Schema.Types.ObjectId;
}

const attemptCounterSchema = new Schema<IExamAttemptCounter>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    attemptsUsed: { type: Number, required: true, default: 0, min: 0 },
    lastSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession' },
  },
  { timestamps: true },
);

attemptCounterSchema.index({ collegeId: 1, studentId: 1, courseId: 1 }, { unique: true });

export const ExamAttemptCounter = model<IExamAttemptCounter>('ExamAttemptCounter', attemptCounterSchema);
