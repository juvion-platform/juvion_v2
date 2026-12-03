import { Schema, model, Document, Types } from 'mongoose';

export type QuestionPaperStatus =
  | 'draft'
  | 'submitted'
  | 'scrutiny_requested'
  | 'scrutiny_approved'
  | 'moderated'
  | 'approved'
  | 'released'
  | 'archived';

export interface IQuestionPaperAccessLog {
  action: 'upload' | 'view' | 'download' | 'scrutiny' | 'moderate' | 'approve' | 'release' | 'emergency_replace' | 'archive';
  actorId?: Types.ObjectId;
  actorName: string;
  role?: string;
  ip?: string;
  userAgent?: string;
  remarks?: string;
  at: Date;
}

export interface IQuestionPaperWorkflowEntry {
  fromStatus?: string;
  toStatus: QuestionPaperStatus;
  action: string;
  actorId?: Types.ObjectId;
  actorName: string;
  remarks?: string;
  at: Date;
}

export interface IQuestionPaper extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  semesterId: Types.ObjectId;
  courseId: Types.ObjectId;
  questionPaperSchemaId?: Types.ObjectId;
  title: string;
  setCode: string;
  version: number;
  maxMarks: number;
  durationMinutes: number;
  setterEvaluatorId?: Types.ObjectId;
  setterFacultyId?: Types.ObjectId;
  setterUserId?: Types.ObjectId;
  setterName: string;
  scrutinyReviewerUserId?: Types.ObjectId;
  scrutinyReviewerFacultyId?: Types.ObjectId;
  scrutinyReviewerName?: string;
  moderatorUserId?: Types.ObjectId;
  moderatorName?: string;
  status: QuestionPaperStatus;
  storageProvider?: 's3' | 'local_encrypted';
  storageKey?: string;
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  sha256?: string;
  encryptionIv?: string;
  encryptionTag?: string;
  confidentialNotes?: string;
  scrutinyRemarks?: string;
  moderationRemarks?: string;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  releasedBy?: Types.ObjectId;
  releasedAt?: Date;
  releaseWindowEnd?: Date;
  isSelectedRelease: boolean;
  replacedPaperId?: Types.ObjectId;
  emergencyReason?: string;
  workflowHistory: IQuestionPaperWorkflowEntry[];
  accessLogs: IQuestionPaperAccessLog[];
  metadata?: Record<string, unknown>;
}

const accessLogSchema = new Schema<IQuestionPaperAccessLog>(
  {
    action: {
      type: String,
      enum: ['upload', 'view', 'download', 'scrutiny', 'moderate', 'approve', 'release', 'emergency_replace', 'archive'],
      required: true,
    },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true, trim: true },
    role: { type: String, trim: true },
    ip: { type: String, trim: true },
    userAgent: { type: String, trim: true },
    remarks: { type: String, trim: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const workflowEntrySchema = new Schema<IQuestionPaperWorkflowEntry>(
  {
    fromStatus: { type: String, trim: true },
    toStatus: {
      type: String,
      enum: ['draft', 'submitted', 'scrutiny_requested', 'scrutiny_approved', 'moderated', 'approved', 'released', 'archived'],
      required: true,
    },
    action: { type: String, required: true, trim: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true, trim: true },
    remarks: { type: String, trim: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * Confidential versioned QuestionPaper instance for an ExamSession + Course + Set.
 * Binary files live exclusively in private encrypted vault/S3 storage and are streamed
 * only through authorized backend download endpoints with full access auditing.
 */
const schema = new Schema<IQuestionPaper>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    questionPaperSchemaId: { type: Schema.Types.ObjectId, ref: 'QuestionPaperSchema' },
    title: { type: String, required: true, trim: true },
    setCode: { type: String, required: true, trim: true, uppercase: true, default: 'A' },
    version: { type: Number, required: true, min: 1, default: 1 },
    maxMarks: { type: Number, required: true, min: 1 },
    durationMinutes: { type: Number, required: true, min: 15, default: 180 },
    setterEvaluatorId: { type: Schema.Types.ObjectId, ref: 'Evaluator' },
    setterFacultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
    setterUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    setterName: { type: String, required: true, trim: true },
    scrutinyReviewerUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    scrutinyReviewerFacultyId: { type: Schema.Types.ObjectId, ref: 'Faculty' },
    scrutinyReviewerName: { type: String, trim: true },
    moderatorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    moderatorName: { type: String, trim: true },
    status: {
      type: String,
      enum: ['draft', 'submitted', 'scrutiny_requested', 'scrutiny_approved', 'moderated', 'approved', 'released', 'archived'],
      required: true,
      default: 'draft',
    },
    storageProvider: { type: String, enum: ['s3', 'local_encrypted'] },
    storageKey: { type: String, select: false },
    fileName: { type: String, trim: true },
    mimeType: { type: String, trim: true },
    fileSizeBytes: { type: Number, min: 0 },
    sha256: { type: String, trim: true },
    encryptionIv: { type: String, select: false },
    encryptionTag: { type: String, select: false },
    confidentialNotes: { type: String, trim: true },
    scrutinyRemarks: { type: String, trim: true },
    moderationRemarks: { type: String, trim: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    releasedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    releasedAt: Date,
    releaseWindowEnd: Date,
    isSelectedRelease: { type: Boolean, default: false },
    replacedPaperId: { type: Schema.Types.ObjectId, ref: 'QuestionPaper' },
    emergencyReason: { type: String, trim: true },
    workflowHistory: { type: [workflowEntrySchema], default: [] },
    accessLogs: { type: [accessLogSchema], default: [] },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examSessionId: 1, courseId: 1, setCode: 1, version: 1 },
  { name: 'uniq_qp_session_course_set_ver', unique: true },
);
schema.index(
  { collegeId: 1, examSessionId: 1, courseId: 1 },
  { name: 'uniq_qp_active_released_course', unique: true, partialFilterExpression: { status: 'released' } },
);
schema.index({ collegeId: 1, examSessionId: 1, status: 1 });

export const QuestionPaper = model<IQuestionPaper>('QuestionPaper', schema);
