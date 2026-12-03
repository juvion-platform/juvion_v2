import { Schema, model, Document } from 'mongoose';

export type ExternalMarkStatus = 'present' | 'absent' | 'withheld' | 'malpractice' | 'not_entered';
export type ExternalMarkVerificationStatus = 'draft' | 'submitted' | 'verified' | 'moderated' | 'locked';

export interface IMarkCorrectionEntry {
  fromMarks: number;
  toMarks: number;
  fromStatus: string;
  toStatus: string;
  reason: string;
  actorId?: Schema.Types.ObjectId;
  actorName: string;
  at: Date;
}

export interface IExternalMark extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId;
  courseId: Schema.Types.ObjectId;
  semesterId: Schema.Types.ObjectId;
  examType: string;
  maxMarks: number;
  marksObtained: number;
  rawMarks?: number;
  moderatedMarks?: number;
  graceMarks?: number;
  moderationReason?: string;
  markStatus?: ExternalMarkStatus;
  result: string;
  enteredBy?: Schema.Types.ObjectId;
  validatedBy?: Schema.Types.ObjectId;
  validatedAt?: Date;
  anomalyFlags?: string[];
  examSessionId?: Schema.Types.ObjectId;
  examScriptId?: Schema.Types.ObjectId;
  dummyCode?: string;
  evaluatorId?: Schema.Types.ObjectId;
  verificationStatus?: ExternalMarkVerificationStatus;
  verifiedBy?: Schema.Types.ObjectId;
  verifiedAt?: Date;
  moderatedBy?: Schema.Types.ObjectId;
  moderatedAt?: Date;
  locked?: boolean;
  lockedBy?: Schema.Types.ObjectId;
  lockedAt?: Date;
  unlockReason?: string;
  unlockedBy?: Schema.Types.ObjectId;
  unlockedAt?: Date;
  entrySource?: 'manual' | 'evaluator' | 'spreadsheet_import' | 'legacy';
  remarks?: string;
  correctionHistory?: IMarkCorrectionEntry[];
}

const correctionSchema = new Schema<IMarkCorrectionEntry>(
  {
    fromMarks: { type: Number, required: true },
    toMarks: { type: Number, required: true },
    fromStatus: { type: String, required: true },
    toStatus: { type: String, required: true },
    reason: { type: String, required: true, trim: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true, trim: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const schema = new Schema<IExternalMark>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  examType: { type: String, enum: ['regular', 'supplementary', 'improvement'], required: true },
  maxMarks: { type: Number, required: true },
  marksObtained: { type: Number, required: true },
  rawMarks: { type: Number },
  moderatedMarks: { type: Number },
  graceMarks: { type: Number },
  moderationReason: { type: String, trim: true },
  markStatus: {
    type: String,
    enum: ['present', 'absent', 'withheld', 'malpractice', 'not_entered'],
    default: 'present',
  },
  result: { type: String, enum: ['pass', 'fail', 'absent', 'withheld'], required: true },
  enteredBy: { type: Schema.Types.ObjectId, ref: 'User' },
  validatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  validatedAt: { type: Date },
  anomalyFlags: [{ type: String }],
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
  examScriptId: { type: Schema.Types.ObjectId, ref: 'ExamScript' },
  dummyCode: { type: String, trim: true, uppercase: true },
  evaluatorId: { type: Schema.Types.ObjectId, ref: 'Evaluator' },
  verificationStatus: {
    type: String,
    enum: ['draft', 'submitted', 'verified', 'moderated', 'locked'],
    default: 'submitted',
  },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: Date,
  moderatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  moderatedAt: Date,
  locked: { type: Boolean, default: false },
  lockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  lockedAt: Date,
  unlockReason: { type: String, trim: true },
  unlockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  unlockedAt: Date,
  entrySource: { type: String, enum: ['manual', 'evaluator', 'spreadsheet_import', 'legacy'], default: 'legacy' },
  remarks: { type: String, trim: true },
  correctionHistory: { type: [correctionSchema], default: [] },
}, { timestamps: true });

schema.index({ collegeId: 1, studentId: 1, courseId: 1, semesterId: 1, examType: 1 });
schema.index(
  { collegeId: 1, examSessionId: 1, studentId: 1, courseId: 1 },
  { name: 'uniq_ext_mark_session_stu_course', unique: true, partialFilterExpression: { examSessionId: { $type: 'objectId' } } },
);

export const ExternalMark = model<IExternalMark>('ExternalMark', schema);
