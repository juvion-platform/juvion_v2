import { Schema, model, Document, Types } from 'mongoose';

export interface IHallTicketCourseSnapshot {
  courseId: Types.ObjectId;
  examScheduleId?: Types.ObjectId;
  courseCode?: string;
  courseName?: string;
  examDate?: Date;
  startTime?: string;
  endTime?: string;
  venue?: string;
  roomName?: string;
  seatNumber?: string;
}

export interface IHallTicketHistoryEntry {
  action: 'generated' | 'issued' | 'revoked' | 'reissued';
  hallTicketNumber: string;
  reason?: string;
  actorId?: Types.ObjectId;
  actorName: string;
  at: Date;
}

export interface IHallTicket extends Document {
  collegeId: Types.ObjectId;
  studentId: Types.ObjectId;
  semesterId: Types.ObjectId;
  hallTicketNumber: string;
  examType: string;
  courses: IHallTicketCourseSnapshot[];
  studentSnapshot?: {
    name?: string;
    rollNumber?: string;
    registrationNumber?: string;
    programmeName?: string;
    departmentName?: string;
  };
  sessionSnapshot?: {
    code?: string;
    name?: string;
    examType?: string;
    policyVersion?: number;
  };
  eligibilityStatus: string;
  reasons?: string[];
  issuedAt?: Date;
  issuedBy?: Types.ObjectId;
  status: 'draft' | 'issued' | 'revoked';
  examSessionId?: Types.ObjectId;
  verificationTokenHash?: string;
  revocationReason?: string;
  revokedAt?: Date;
  revokedBy?: Types.ObjectId;
  reissueCount?: number;
  history?: IHallTicketHistoryEntry[];
}

const courseSnapshotSchema = new Schema<IHallTicketCourseSnapshot>(
  {
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule' },
    courseCode: String,
    courseName: String,
    examDate: Date,
    startTime: String,
    endTime: String,
    venue: String,
    roomName: String,
    seatNumber: String,
  },
  { _id: false },
);

const historySchema = new Schema<IHallTicketHistoryEntry>(
  {
    action: { type: String, enum: ['generated', 'issued', 'revoked', 'reissued'], required: true },
    hallTicketNumber: { type: String, required: true },
    reason: String,
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const schema = new Schema<IHallTicket>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
    hallTicketNumber: { type: String, required: true },
    examType: { type: String, enum: ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'], required: true },
    courses: { type: [courseSnapshotSchema], default: [] },
    studentSnapshot: {
      name: String,
      rollNumber: String,
      registrationNumber: String,
      programmeName: String,
      departmentName: String,
    },
    sessionSnapshot: {
      code: String,
      name: String,
      examType: String,
      policyVersion: Number,
    },
    eligibilityStatus: { type: String, enum: ['eligible', 'ineligible', 'conditional'], required: true },
    reasons: [String],
    issuedAt: Date,
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['draft', 'issued', 'revoked'], default: 'draft' },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
    verificationTokenHash: { type: String, trim: true, select: false },
    revocationReason: { type: String, trim: true },
    revokedAt: Date,
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reissueCount: { type: Number, default: 0, min: 0 },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, studentId: 1, examSessionId: 1 },
  {
    name: 'uniq_college_student_session_hallticket',
    unique: true,
    partialFilterExpression: {
      studentId: { $type: 'objectId' },
      examSessionId: { $type: 'objectId' },
    },
  },
);
schema.index({ collegeId: 1, hallTicketNumber: 1 }, { unique: true });
schema.index({ verificationTokenHash: 1 }, { name: 'idx_hallticket_verify_hash', sparse: true });

export const HallTicket = model<IHallTicket>('HallTicket', schema);

/**
 * Atomic per-session collision-free Hall Ticket number sequence counter.
 */
export interface IHallTicketCounter extends Document {
  collegeId: Types.ObjectId;
  key: string;
  seq: number;
}

const counterSchema = new Schema<IHallTicketCounter>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true },
    key: { type: String, required: true },
    seq: { type: Number, required: true, default: 0, min: 0 },
  },
  { timestamps: true },
);

counterSchema.index({ collegeId: 1, key: 1 }, { unique: true });

export const HallTicketCounter = model<IHallTicketCounter>('HallTicketCounter', counterSchema);
