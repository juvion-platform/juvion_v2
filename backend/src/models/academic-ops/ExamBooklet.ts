import { Schema, model, Document, Types } from 'mongoose';

export type BookletItemStatus = 'issued' | 'returned' | 'damaged' | 'missing' | 'unused';

export interface IExamBookletIssuance {
  serialNumber: number;
  studentId?: Types.ObjectId;
  examRegistrationId?: Types.ObjectId;
  status: BookletItemStatus;
  issuedBy?: Types.ObjectId;
  issuedAt?: Date;
  returnedAt?: Date;
  remarks?: string;
}

/**
 * ExamBooklet — serial-range tracked answer booklet bundle for a scheduled exam & room.
 */
export interface IExamBooklet extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  examScheduleId: Types.ObjectId;
  roomId?: Types.ObjectId;
  roomName: string;
  seriesPrefix: string;
  serialStart: number;
  serialEnd: number;
  totalAllocated: number;
  issuances: IExamBookletIssuance[];
  reconciled: boolean;
  discrepancyCount: number;
  reconciliationNotes?: string;
  reconciledBy?: Types.ObjectId;
  reconciledByName?: string;
  reconciledAt?: Date;
}

const issuanceSchema = new Schema<IExamBookletIssuance>(
  {
    serialNumber: { type: Number, required: true, min: 1 },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student' },
    examRegistrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration' },
    status: { type: String, enum: ['issued', 'returned', 'damaged', 'missing', 'unused'], required: true, default: 'unused' },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    issuedAt: Date,
    returnedAt: Date,
    remarks: { type: String, trim: true },
  },
  { _id: false },
);

const schema = new Schema<IExamBooklet>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    roomName: { type: String, required: true, trim: true },
    seriesPrefix: { type: String, required: true, trim: true, uppercase: true },
    serialStart: { type: Number, required: true, min: 1 },
    serialEnd: { type: Number, required: true, min: 1 },
    totalAllocated: { type: Number, required: true, min: 1 },
    issuances: { type: [issuanceSchema], default: [] },
    reconciled: { type: Boolean, default: false },
    discrepancyCount: { type: Number, default: 0, min: 0 },
    reconciliationNotes: { type: String, trim: true },
    reconciledBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reconciledByName: String,
    reconciledAt: Date,
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examScheduleId: 1, roomName: 1, seriesPrefix: 1 },
  { name: 'uniq_booklet_bundle', unique: true },
);

export const ExamBooklet = model<IExamBooklet>('ExamBooklet', schema);

