import { Schema, model, Document, Types } from 'mongoose';

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';
export type IncidentCategory = 'impersonation' | 'copying' | 'electronic_device' | 'disturbance' | 'other';
export type IncidentStatus = 'reported' | 'under_review' | 'resolved' | 'dismissed';

export interface IExamIncidentHistory {
  action: 'reported' | 'review_started' | 'resolved' | 'dismissed';
  notes?: string;
  actorId?: Types.ObjectId;
  actorName: string;
  at: Date;
}

/**
 * ExamIncident — confidential malpractice / examination-day incident record.
 * Confidentiality & result-integrity rule: reviewing or resolving an incident NEVER auto-fails
 * a student's official GradeCard or SemesterResult; any disciplinary decision must pass through
 * formal committee review separately.
 */
export interface IExamIncident extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  examScheduleId: Types.ObjectId;
  courseId: Types.ObjectId;
  studentId: Types.ObjectId;
  examRegistrationId?: Types.ObjectId;
  roomId?: Types.ObjectId;
  roomName?: string;
  severity: IncidentSeverity;
  category: IncidentCategory;
  description: string;
  seizedItems?: string;
  status: IncidentStatus;
  confidential: boolean;
  reportedBy?: Types.ObjectId;
  reportedByName: string;
  reportedAt: Date;
  committeeDecision?: string;
  actionRecommended?: 'none' | 'warning' | 'refer_to_committee';
  resolvedBy?: Types.ObjectId;
  resolvedByName?: string;
  resolvedAt?: Date;
  history: IExamIncidentHistory[];
}

const historySchema = new Schema<IExamIncidentHistory>(
  {
    action: { type: String, enum: ['reported', 'review_started', 'resolved', 'dismissed'], required: true },
    notes: String,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const schema = new Schema<IExamIncident>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    examRegistrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration' },
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    roomName: { type: String, trim: true },
    severity: { type: String, enum: ['low', 'medium', 'high', 'critical'], required: true, default: 'medium' },
    category: {
      type: String,
      enum: ['impersonation', 'copying', 'electronic_device', 'disturbance', 'other'],
      required: true,
    },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    seizedItems: { type: String, trim: true, maxlength: 500 },
    status: { type: String, enum: ['reported', 'under_review', 'resolved', 'dismissed'], default: 'reported' },
    confidential: { type: Boolean, default: true, immutable: true },
    reportedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reportedByName: { type: String, required: true },
    reportedAt: { type: Date, required: true, default: Date.now },
    committeeDecision: { type: String, trim: true, maxlength: 2000 },
    actionRecommended: { type: String, enum: ['none', 'warning', 'refer_to_committee'], default: 'none' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedByName: String,
    resolvedAt: Date,
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);

schema.index({ collegeId: 1, examSessionId: 1, status: 1 });
schema.index({ collegeId: 1, studentId: 1, examSessionId: 1 });

export const ExamIncident = model<IExamIncident>('ExamIncident', schema);

