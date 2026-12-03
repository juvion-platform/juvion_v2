import { Schema, model, Document } from 'mongoose';

export interface IScheduleRevisionEntry {
  revision: number;
  action: string;
  date?: Date;
  startTime?: string;
  endTime?: string;
  venue?: string;
  roomId?: Schema.Types.ObjectId;
  reason?: string;
  actorId?: Schema.Types.ObjectId;
  actorName: string;
  at: Date;
}

export interface IExamSchedule extends Document {
  collegeId: Schema.Types.ObjectId;
  semesterId: Schema.Types.ObjectId;
  courseId: Schema.Types.ObjectId;
  examType: string;
  date: Date;
  startTime: string;
  endTime: string;
  venue?: string;
  roomId?: Schema.Types.ObjectId;
  invigilatorIds?: Schema.Types.ObjectId[];
  scheduleGroup?: string;
  status: string;
  revisionNumber: number;
  revisionLock?: {
    token: string;
    at: Date;
  };
  approvedBy?: Schema.Types.ObjectId;
  approvedAt?: Date;
  publishedBy?: Schema.Types.ObjectId;
  publishedAt?: Date;
  cancelledBy?: Schema.Types.ObjectId;
  cancelledAt?: Date;
  cancellationReason?: string;
  revisionHistory?: IScheduleRevisionEntry[];
  seatingPlanId?: Schema.Types.ObjectId;
  invigilationRosterId?: Schema.Types.ObjectId;
  examSessionId?: Schema.Types.ObjectId;
}

const revisionEntrySchema = new Schema<IScheduleRevisionEntry>(
  {
    revision: { type: Number, required: true },
    action: { type: String, required: true },
    date: Date,
    startTime: String,
    endTime: String,
    venue: String,
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    reason: String,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const schema = new Schema<IExamSchedule>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  examType: { type: String, enum: ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'], required: true },
  date: { type: Date, required: true },
  startTime: { type: String, required: true },
  endTime: { type: String, required: true },
  venue: String,
  roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
  invigilatorIds: [{ type: Schema.Types.ObjectId, ref: 'Faculty' }],
  scheduleGroup: { type: String, trim: true },
  status: { type: String, enum: ['draft', 'approved', 'scheduled', 'conducted', 'cancelled'], default: 'scheduled' },
  revisionNumber: { type: Number, default: 1, min: 1 },
  revisionLock: {
    token: String,
    at: Date,
  },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  publishedAt: Date,
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: Date,
  cancellationReason: String,
  revisionHistory: { type: [revisionEntrySchema], default: [] },
  seatingPlanId: { type: Schema.Types.ObjectId, ref: 'SeatingPlan' },
  invigilationRosterId: { type: Schema.Types.ObjectId, ref: 'InvigilationRoster' },
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
}, { timestamps: true });

schema.index({ collegeId: 1, semesterId: 1, date: 1 });
schema.index({ collegeId: 1, examSessionId: 1, courseId: 1, status: 1 });

export const ExamSchedule = model<IExamSchedule>('ExamSchedule', schema);
