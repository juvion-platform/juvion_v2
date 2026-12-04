import { Schema, model, Document } from 'mongoose';

export interface ICondonationHistoryEntry {
  status: string;
  actorId?: Schema.Types.ObjectId;
  actorName: string;
  reason?: string;
  at: Date;
}

export interface ICondonationRequest extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId;
  courseOfferingId: Schema.Types.ObjectId;
  semesterId: Schema.Types.ObjectId;
  reason: string;
  description: string;
  supportingDocuments?: string[];
  classesRequested: number;
  attendancePercentAtRequest?: number;
  shortageClasses?: number;
  status: string;
  reviewedBy?: Schema.Types.ObjectId;
  reviewedAt?: Date;
  reviewRemarks?: string;
  linkedToEligibility: boolean;
  examSessionId?: Schema.Types.ObjectId;
  feeInvoiceId?: Schema.Types.ObjectId;
  feeCleared?: boolean;
  history?: ICondonationHistoryEntry[];
}

const historySchema = new Schema<ICondonationHistoryEntry>(
  {
    status: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    reason: { type: String },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const schema = new Schema<ICondonationRequest>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  courseOfferingId: { type: Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  reason: { type: String, enum: ['medical', 'od', 'family_emergency', 'other'], required: true },
  description: { type: String, required: true },
  supportingDocuments: [String],
  classesRequested: { type: Number, required: true },
  attendancePercentAtRequest: { type: Number, min: 0, max: 100 },
  shortageClasses: { type: Number, min: 0 },
  status: { type: String, enum: ['submitted', 'under_review', 'approved', 'rejected'], default: 'submitted' },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
  reviewRemarks: String,
  linkedToEligibility: { type: Boolean, default: false },
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
  feeInvoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
  feeCleared: { type: Boolean, default: false },
  history: { type: [historySchema], default: [] },
}, { timestamps: true });

schema.index({ collegeId: 1, studentId: 1, semesterId: 1 });
schema.index({ collegeId: 1, semesterId: 1, status: 1 });
schema.index({ collegeId: 1, examSessionId: 1, studentId: 1, courseOfferingId: 1 });

export const CondonationRequest = model<ICondonationRequest>('CondonationRequest', schema);
