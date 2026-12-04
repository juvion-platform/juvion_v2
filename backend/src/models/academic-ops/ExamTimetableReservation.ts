import { Schema, model, Document, Types } from 'mongoose';

export interface ITimetableReservationEntry {
  examScheduleId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  courseId: Types.ObjectId;
  roomId?: Types.ObjectId;
  facultyIds: Types.ObjectId[];
  studentIds: Types.ObjectId[];
  startTime: string;
  endTime: string;
  scheduleGroup?: string;
  status: 'reserved' | 'published';
  claimToken?: string;
}

export interface IExamTimetableReservation extends Document {
  collegeId: Types.ObjectId;
  dateKey: string;
  revision: number;
  entries: ITimetableReservationEntry[];
}

const entrySchema = new Schema<ITimetableReservationEntry>(
  {
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule', required: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    roomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    facultyIds: { type: [Schema.Types.ObjectId], default: [] },
    studentIds: { type: [Schema.Types.ObjectId], default: [] },
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
    scheduleGroup: { type: String },
    status: { type: String, enum: ['reserved', 'published'], default: 'reserved' },
    claimToken: { type: String },
  },
  { _id: false },
);

/**
 * Authoritative college + calendar-day timetable conflict reservation document.
 * All timetable publish, revision, and cancellation paths acquire and mutate
 * `entries` using optimistic CAS on `(collegeId, dateKey, revision)`.
 */
const schema = new Schema<IExamTimetableReservation>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    dateKey: { type: String, required: true, trim: true },
    revision: { type: Number, required: true, default: 0 },
    entries: { type: [entrySchema], default: [] },
  },
  { timestamps: true },
);

schema.index({ collegeId: 1, dateKey: 1 }, { unique: true });

export const ExamTimetableReservation = model<IExamTimetableReservation>(
  'ExamTimetableReservation',
  schema,
);

