import { Schema, model, Document, Types } from 'mongoose';

/**
 * ExamCentreAllocation — session-level allocation linking master ExamRoom / ExamCentreTemplate
 * to an ExamSession without duplicating room master data.
 */
export interface IExamCentreAllocation extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  examRoomId: Types.ObjectId;
  centreTemplateId?: Types.ObjectId;
  allocatedCapacity: number;
  invigilatorsRequired: number;
  accessible: boolean;
  accessibilityNotes?: string;
  status: 'allocated' | 'released';
  allocatedBy?: Types.ObjectId;
  releasedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IExamCentreAllocation>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    examRoomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom', required: true },
    centreTemplateId: { type: Schema.Types.ObjectId, ref: 'ExamCentreTemplate' },
    allocatedCapacity: { type: Number, required: true, min: 1 },
    invigilatorsRequired: { type: Number, required: true, min: 0, default: 1 },
    accessible: { type: Boolean, default: false },
    accessibilityNotes: { type: String, trim: true },
    status: { type: String, enum: ['allocated', 'released'], default: 'allocated' },
    allocatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    releasedAt: Date,
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examSessionId: 1, examRoomId: 1 },
  {
    name: 'uniq_active_session_room',
    unique: true,
    partialFilterExpression: { status: 'allocated' },
  },
);

export const ExamCentreAllocation = model<IExamCentreAllocation>('ExamCentreAllocation', schema);

