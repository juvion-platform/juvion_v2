import { Schema, model, Document, Types } from 'mongoose';

export type AccommodationType =
  | 'scribe'
  | 'extra_time_minutes'
  | 'ground_floor_room'
  | 'enlarged_print'
  | 'separate_room'
  | 'assistive_device';

/**
 * ExamAccommodation — special operational exam arrangement for eligible students.
 * Privacy boundary: stores operational instructions ONLY (extra minutes, ground floor, scribe name);
 * confidential medical diagnosis documents are stored externally and never exposed to seating/faculty views.
 */
export interface IExamAccommodation extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  studentId: Types.ObjectId;
  arrangementType: AccommodationType;
  extraMinutes?: number;
  scribeName?: string;
  assignedRoomId?: Types.ObjectId;
  operationalInstructions?: string;
  /** Opaque internal reference key; never returned to faculty/seating summaries */
  medicalReferenceCode?: string;
  status: 'requested' | 'approved' | 'rejected';
  requestedBy?: Types.ObjectId;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  decisionReason?: string;
}

const schema = new Schema<IExamAccommodation>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    arrangementType: {
      type: String,
      enum: ['scribe', 'extra_time_minutes', 'ground_floor_room', 'enlarged_print', 'separate_room', 'assistive_device'],
      required: true,
    },
    extraMinutes: { type: Number, min: 0, max: 180 },
    scribeName: { type: String, trim: true, maxlength: 120 },
    assignedRoomId: { type: Schema.Types.ObjectId, ref: 'ExamRoom' },
    operationalInstructions: { type: String, trim: true, maxlength: 500 },
    medicalReferenceCode: { type: String, trim: true, select: false },
    status: { type: String, enum: ['requested', 'approved', 'rejected'], default: 'requested' },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
    decisionReason: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examSessionId: 1, studentId: 1, arrangementType: 1 },
  { name: 'uniq_student_session_accommodation', unique: true },
);

export const ExamAccommodation = model<IExamAccommodation>('ExamAccommodation', schema);

