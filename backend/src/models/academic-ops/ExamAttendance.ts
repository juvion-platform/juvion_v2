import { Schema, model, Document, Types } from 'mongoose';

export type ExamAttendanceStatus = 'present' | 'absent' | 'malpractice' | 'withheld' | 'excused';

export interface IExamAttendanceRecord {
  studentId: Types.ObjectId;
  examRegistrationId: Types.ObjectId;
  seatNumber?: string;
  roomName?: string;
  status: ExamAttendanceStatus;
  remarks?: string;
  markedBy?: Types.ObjectId;
  markedAt?: Date;
}

export interface IExamAttendanceCorrection {
  studentId: Types.ObjectId;
  fromStatus: ExamAttendanceStatus;
  toStatus: ExamAttendanceStatus;
  reason: string;
  actorId?: Types.ObjectId;
  actorName: string;
  at: Date;
}

export interface IExamAttendance extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  examScheduleId: Types.ObjectId;
  courseId: Types.ObjectId;
  date: Date;
  finalized: boolean;
  finalizedBy?: Types.ObjectId;
  finalizedByName?: string;
  finalizedAt?: Date;
  records: IExamAttendanceRecord[];
  correctionHistory: IExamAttendanceCorrection[];
  version: number;
}

const recordSchema = new Schema<IExamAttendanceRecord>(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    examRegistrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration', required: true },
    seatNumber: String,
    roomName: String,
    status: { type: String, enum: ['present', 'absent', 'malpractice', 'withheld', 'excused'], required: true, default: 'present' },
    remarks: String,
    markedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    markedAt: Date,
  },
  { _id: false },
);

const correctionSchema = new Schema<IExamAttendanceCorrection>(
  {
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    fromStatus: { type: String, enum: ['present', 'absent', 'malpractice', 'withheld', 'excused'], required: true },
    toStatus: { type: String, enum: ['present', 'absent', 'malpractice', 'withheld', 'excused'], required: true },
    reason: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const schema = new Schema<IExamAttendance>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    date: { type: Date, required: true },
    finalized: { type: Boolean, default: false },
    finalizedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    finalizedByName: String,
    finalizedAt: Date,
    records: { type: [recordSchema], default: [] },
    correctionHistory: { type: [correctionSchema], default: [] },
    version: { type: Number, default: 1, min: 1 },
  },
  { timestamps: true },
);

schema.index({ collegeId: 1, examScheduleId: 1 }, { name: 'uniq_college_schedule_attendance', unique: true });

export const ExamAttendance = model<IExamAttendance>('ExamAttendance', schema);

