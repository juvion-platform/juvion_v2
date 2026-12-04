import { Schema, model, Document, Types } from 'mongoose';

export type ResultVersionStatus =
  | 'computed'
  | 'dept_verified'
  | 'board_review'
  | 'approved'
  | 'published'
  | 'superseded';

export interface IResultVersionCourseSnapshot {
  courseId: Types.ObjectId;
  courseCode: string;
  courseName: string;
  courseType?: string;
  credits: number;
  internalMarks: number;
  internalMax: number;
  externalMarks: number;
  externalMax: number;
  practicalMarks?: number;
  practicalMax?: number;
  totalMarks: number;
  totalMax: number;
  percentage: number;
  grade: string;
  gradePoints: number;
  markStatus: 'present' | 'absent' | 'withheld' | 'malpractice' | 'not_entered';
  result: 'pass' | 'fail' | 'absent' | 'withheld' | 'malpractice' | 'incomplete';
  attemptType: 'regular' | 'supplementary' | 'improvement';
  attemptNumber: number;
  isAuditExcluded: boolean;
}

export interface IResultVersion extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  semesterId: Types.ObjectId;
  studentId: Types.ObjectId;
  semesterResultId: Types.ObjectId;
  version: number;
  status: ResultVersionStatus;
  policyId: Types.ObjectId;
  policyVersion: number;
  attemptType: 'regular' | 'supplementary' | 'improvement';
  isCorrection: boolean;
  correctionReason?: string;
  supersededByVersionId?: Types.ObjectId;
  supersededAt?: Date;
  sgpa: number;
  cgpa: number;
  totalCreditsRegistered: number;
  totalCreditsEarned: number;
  backlogs: number;
  result: 'pass' | 'fail' | 'detained' | 'withheld' | 'incomplete';
  promotionStatus: 'promoted' | 'detained' | 'year_back' | 'graduated' | 'pending';
  boardDecision?: string;
  approvalReason?: string;
  courses: IResultVersionCourseSnapshot[];
  computedBy?: Types.ObjectId;
  computedByName?: string;
  computedAt: Date;
  verifiedBy?: Types.ObjectId;
  verifiedByName?: string;
  verifiedAt?: Date;
  boardReviewedBy?: Types.ObjectId;
  boardReviewedByName?: string;
  boardReviewedAt?: Date;
  approvedBy?: Types.ObjectId;
  approvedByName?: string;
  approvedAt?: Date;
  publishedBy?: Types.ObjectId;
  publishedByName?: string;
  publishedAt?: Date;
}

const courseSnapshotSchema = new Schema<IResultVersionCourseSnapshot>(
  {
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    courseCode: { type: String, required: true, trim: true },
    courseName: { type: String, required: true, trim: true },
    courseType: { type: String, trim: true },
    credits: { type: Number, required: true },
    internalMarks: { type: Number, required: true },
    internalMax: { type: Number, required: true },
    externalMarks: { type: Number, required: true },
    externalMax: { type: Number, required: true },
    practicalMarks: { type: Number },
    practicalMax: { type: Number },
    totalMarks: { type: Number, required: true },
    totalMax: { type: Number, required: true },
    percentage: { type: Number, required: true },
    grade: { type: String, required: true },
    gradePoints: { type: Number, required: true },
    markStatus: {
      type: String,
      enum: ['present', 'absent', 'withheld', 'malpractice', 'not_entered'],
      required: true,
    },
    result: {
      type: String,
      enum: ['pass', 'fail', 'absent', 'withheld', 'malpractice', 'incomplete'],
      required: true,
    },
    attemptType: {
      type: String,
      enum: ['regular', 'supplementary', 'improvement'],
      default: 'regular',
    },
    attemptNumber: { type: Number, default: 1, min: 1 },
    isAuditExcluded: { type: Boolean, default: false },
  },
  { _id: false },
);

const resultVersionSchema = new Schema<IResultVersion>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    semesterResultId: { type: Schema.Types.ObjectId, ref: 'SemesterResult', required: true },
    version: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: ['computed', 'dept_verified', 'board_review', 'approved', 'published', 'superseded'],
      default: 'computed',
    },
    policyId: { type: Schema.Types.ObjectId, ref: 'ExamPolicy', required: true },
    policyVersion: { type: Number, required: true, min: 1 },
    attemptType: {
      type: String,
      enum: ['regular', 'supplementary', 'improvement'],
      default: 'regular',
    },
    isCorrection: { type: Boolean, default: false },
    correctionReason: { type: String, trim: true },
    supersededByVersionId: { type: Schema.Types.ObjectId, ref: 'ResultVersion' },
    supersededAt: { type: Date },
    sgpa: { type: Number, required: true },
    cgpa: { type: Number, required: true },
    totalCreditsRegistered: { type: Number, required: true },
    totalCreditsEarned: { type: Number, required: true },
    backlogs: { type: Number, default: 0 },
    result: {
      type: String,
      enum: ['pass', 'fail', 'detained', 'withheld', 'incomplete'],
      required: true,
    },
    promotionStatus: {
      type: String,
      enum: ['promoted', 'detained', 'year_back', 'graduated', 'pending'],
      default: 'pending',
    },
    boardDecision: { type: String, trim: true },
    approvalReason: { type: String, trim: true },
    courses: { type: [courseSnapshotSchema], default: [] },
    computedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    computedByName: { type: String, trim: true },
    computedAt: { type: Date, required: true, default: Date.now },
    verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    verifiedByName: { type: String, trim: true },
    verifiedAt: { type: Date },
    boardReviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    boardReviewedByName: { type: String, trim: true },
    boardReviewedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedByName: { type: String, trim: true },
    approvedAt: { type: Date },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedByName: { type: String, trim: true },
    publishedAt: { type: Date },
  },
  { timestamps: true },
);

resultVersionSchema.index(
  { collegeId: 1, studentId: 1, examSessionId: 1, version: 1 },
  { unique: true, name: 'uniq_result_version_stu_sess' },
);
resultVersionSchema.index({ collegeId: 1, examSessionId: 1, status: 1 });
resultVersionSchema.index({ collegeId: 1, semesterResultId: 1, version: -1 });
resultVersionSchema.index({ collegeId: 1, studentId: 1, semesterId: 1, status: 1 });

export const ResultVersion = model<IResultVersion>('ResultVersion', resultVersionSchema);
