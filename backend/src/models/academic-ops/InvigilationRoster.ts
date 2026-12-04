import { Schema, model, Document, Types } from 'mongoose';

export interface IInvigilationDuty {
  facultyId: Types.ObjectId;
  roomId?: Types.ObjectId;
  roomName: string;
  role: 'chief' | 'assistant' | 'flying_squad';
  status?: 'assigned' | 'replaced' | 'completed';
  assignedAt?: Date;
}

export interface IInvigilationReplacement {
  oldFacultyId: Types.ObjectId;
  newFacultyId: Types.ObjectId;
  roomName: string;
  role: string;
  reason: string;
  actorId?: Types.ObjectId;
  actorName: string;
  at: Date;
}

export interface IInvigilationRoster extends Document {
  collegeId: Types.ObjectId;
  examSessionId?: Types.ObjectId;
  examScheduleId: Types.ObjectId;
  duties: IInvigilationDuty[];
  replacementHistory?: IInvigilationReplacement[];
  status: 'draft' | 'published';
  revisionNumber: number;
  generatedBy?: Types.ObjectId;
  publishedBy?: Types.ObjectId;
  publishedAt?: Date;
  notificationId?: Types.ObjectId;
}

const dutySchema = new Schema<IInvigilationDuty>(
  {
    facultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    roomName: { type: String, required: true },
    role: { type: String, enum: ['chief', 'assistant', 'flying_squad'], required: true },
    status: { type: String, enum: ['assigned', 'replaced', 'completed'], default: 'assigned' },
    assignedAt: Date,
  },
  { _id: false },
);

const replacementSchema = new Schema<IInvigilationReplacement>(
  {
    oldFacultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    newFacultyId: { type: Schema.Types.ObjectId, ref: 'Faculty', required: true },
    roomName: { type: String, required: true },
    role: { type: String, required: true },
    reason: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const schema = new Schema<IInvigilationRoster>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    duties: { type: [dutySchema], default: [] },
    replacementHistory: { type: [replacementSchema], default: [] },
    status: { type: String, enum: ['draft', 'published'], default: 'draft' },
    revisionNumber: { type: Number, default: 1, min: 1 },
    generatedBy: { type: Schema.Types.ObjectId, ref: 'Person' },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedAt: Date,
    notificationId: { type: Schema.Types.ObjectId, ref: 'ExamNotification' },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examScheduleId: 1 },
  {
    name: 'uniq_college_schedule_invigilation',
    unique: true,
    partialFilterExpression: { examScheduleId: { $type: 'objectId' } },
  },
);
schema.index({ collegeId: 1, 'duties.facultyId': 1 });

export const InvigilationRoster = model<IInvigilationRoster>('InvigilationRoster', schema);
