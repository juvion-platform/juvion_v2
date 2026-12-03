import { Schema, model, Document } from 'mongoose';

export interface IInternalMark extends Document {
  collegeId: Schema.Types.ObjectId;
  assessmentId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId;
  marksObtained: number;
  markStatus?: 'present' | 'absent' | 'not_entered';
  remarks?: string;
  locked?: boolean;
  verifiedBy?: Schema.Types.ObjectId;
  verifiedAt?: Date;
}

const schema = new Schema<IInternalMark>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  assessmentId: { type: Schema.Types.ObjectId, ref: 'InternalAssessment', required: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  marksObtained: { type: Number, required: true },
  markStatus: { type: String, enum: ['present', 'absent', 'not_entered'], default: 'present' },
  remarks: String,
  locked: { type: Boolean, default: false },
  verifiedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  verifiedAt: Date,
}, { timestamps: true });

schema.index({ collegeId: 1, assessmentId: 1, studentId: 1 }, { unique: true });

export const InternalMark = model<IInternalMark>('InternalMark', schema);
