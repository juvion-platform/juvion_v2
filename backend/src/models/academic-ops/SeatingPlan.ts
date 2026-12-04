import { Schema, model, Document, Types } from 'mongoose';

export interface ISeatingAssignment {
  seatNumber: string;
  row?: number;
  col?: number;
  studentId: Types.ObjectId;
  studentCode?: string;
  examRegistrationId: Types.ObjectId;
  accommodationApplied?: string;
}

export interface ISeatingPlan extends Document {
  collegeId: Types.ObjectId;
  examSessionId?: Types.ObjectId;
  examScheduleId: Types.ObjectId;
  roomId?: Types.ObjectId;
  roomName: string;
  capacity: number;
  layout?: { rows: number; cols: number };
  assignments: ISeatingAssignment[];
  shortageCount?: number;
  status: 'draft' | 'published';
  revisionNumber: number;
  generatedBy?: Types.ObjectId;
  finalizedBy?: Types.ObjectId;
  finalizedAt?: Date;
}

const assignmentSchema = new Schema<ISeatingAssignment>(
  {
    seatNumber: { type: String, required: true },
    row: { type: Number, min: 1 },
    col: { type: Number, min: 1 },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    studentCode: { type: String, trim: true },
    examRegistrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration', required: true },
    accommodationApplied: { type: String, trim: true },
  },
  { _id: false },
);

const schema = new Schema<ISeatingPlan>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    roomName: { type: String, required: true },
    capacity: { type: Number, required: true },
    layout: {
      rows: { type: Number, min: 1 },
      cols: { type: Number, min: 1 },
    },
    assignments: { type: [assignmentSchema], default: [] },
    shortageCount: { type: Number, min: 0, default: 0 },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    revisionNumber: { type: Number, default: 1, min: 1 },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'Person' },
    finalizedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    finalizedAt: Date,
  },
  { timestamps: true },
);

schema.index({ collegeId: 1, examScheduleId: 1 });
schema.index({ collegeId: 1, examSessionId: 1, 'assignments.studentId': 1 });
schema.index(
  { collegeId: 1, examSessionId: 1, examScheduleId: 1, roomId: 1 },
  {
    name: 'uniq_session_schedule_room_seating',
    unique: true,
    partialFilterExpression: {
      examSessionId: { $type: 'objectId' },
      roomId: { $type: 'objectId' },
    },
  },
);

export const SeatingPlan = model<ISeatingPlan>('SeatingPlan', schema);
