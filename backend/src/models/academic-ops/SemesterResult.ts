import { Schema, model, Document } from 'mongoose';

export interface ISemesterResult extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId; semesterId: Schema.Types.ObjectId; sgpa: number; cgpa: number; totalCreditsEarned: number; totalCreditsRegistered: number; backlogs: number; result: string;
  promotionStatus?: string;
  boardDecision?: string;
  publishedAt?: Date;
  status?: string;
  examSessionId?: Schema.Types.ObjectId;
  policyId?: Schema.Types.ObjectId;
  policyVersion?: number;
  currentVersion?: number;
  latestResultVersionId?: Schema.Types.ObjectId;
  publishedVersionId?: Schema.Types.ObjectId;
  attemptType?: 'regular' | 'supplementary' | 'improvement';
  withheldCount?: number;
  malpracticeCount?: number;
  absentCount?: number;
  deptVerifiedBy?: Schema.Types.ObjectId;
  deptVerifiedAt?: Date;
  boardReviewedBy?: Schema.Types.ObjectId;
  boardReviewedAt?: Date;
  approvedBy?: Schema.Types.ObjectId;
  approvedAt?: Date;
  approvalReason?: string;
  publishedBy?: Schema.Types.ObjectId;
  correctionCount?: number;
  lastCorrectedAt?: Date;
  lastCorrectionReason?: string;
}

const schema = new Schema<ISemesterResult>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  sgpa: { type: Number, required: true },
  cgpa: { type: Number, required: true },
  totalCreditsEarned: { type: Number, required: true },
  totalCreditsRegistered: { type: Number, required: true },
  backlogs: { type: Number, default: 0 },
  result: { type: String, enum: ['pass', 'fail', 'detained', 'withheld', 'incomplete'], required: true },
  promotionStatus: { type: String, enum: ['promoted', 'detained', 'year_back', 'graduated', 'pending'], default: 'pending' },
  boardDecision: { type: String },
  publishedAt: { type: Date },
  status: { type: String, enum: ['draft', 'computed', 'dept_verified', 'board_review', 'approved', 'published'], default: 'draft' },
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
  policyId: { type: Schema.Types.ObjectId, ref: 'ExamPolicy' },
  policyVersion: { type: Number, min: 1 },
  currentVersion: { type: Number, default: 1, min: 1 },
  latestResultVersionId: { type: Schema.Types.ObjectId, ref: 'ResultVersion' },
  publishedVersionId: { type: Schema.Types.ObjectId, ref: 'ResultVersion' },
  attemptType: { type: String, enum: ['regular', 'supplementary', 'improvement'] },
  withheldCount: { type: Number, default: 0 },
  malpracticeCount: { type: Number, default: 0 },
  absentCount: { type: Number, default: 0 },
  deptVerifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  deptVerifiedAt: { type: Date },
  boardReviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  boardReviewedAt: { type: Date },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: { type: Date },
  approvalReason: { type: String },
  publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  correctionCount: { type: Number, default: 0 },
  lastCorrectedAt: { type: Date },
  lastCorrectionReason: { type: String },
}, { timestamps: true });

schema.index(
  { collegeId: 1, examSessionId: 1, studentId: 1, semesterId: 1 },
  { unique: true, partialFilterExpression: { examSessionId: { $type: 'objectId' } }, name: 'uniq_semester_result_session' },
);
schema.index(
  { collegeId: 1, studentId: 1, semesterId: 1 },
  { unique: true, partialFilterExpression: { examSessionId: { $exists: false } }, name: 'uniq_semester_result_legacy' },
);
schema.index({ collegeId: 1, examSessionId: 1, status: 1 });

export const SemesterResult = model<ISemesterResult>('SemesterResult', schema);
