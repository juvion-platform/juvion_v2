import { Schema, model, Document, Types } from 'mongoose';

export type ExamScriptEvaluationStatus =
  | 'unassigned'
  | 'assigned'
  | 'marks_entered'
  | 'verified'
  | 'moderated'
  | 'locked';

/**
 * ExamScript — anonymous coded evaluation script linking a student's session registration
 * and physical answer booklet to a non-PII `dummyCode` / `barcode`.
 */
export interface IExamScript extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  semesterId: Types.ObjectId;
  courseId: Types.ObjectId;
  examScheduleId?: Types.ObjectId;
  studentId: Types.ObjectId;
  examRegistrationId?: Types.ObjectId;
  bookletId?: Types.ObjectId;
  bookletSeriesPrefix?: string;
  bookletSerialNumber?: number;
  dummyCode: string;
  barcode: string;
  attendanceStatus: 'present' | 'absent' | 'malpractice' | 'withheld' | 'unknown';
  assignedEvaluatorId?: Types.ObjectId;
  evaluatorAllocationId?: Types.ObjectId;
  bundleCode?: string;
  evaluationStatus: ExamScriptEvaluationStatus;
  assignedAt?: Date;
  metadata?: Record<string, unknown>;
}

const schema = new Schema<IExamScript>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    examScheduleId: { type: Schema.Types.ObjectId, ref: 'ExamSchedule' },
    studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
    examRegistrationId: { type: Schema.Types.ObjectId, ref: 'ExamRegistration' },
    bookletId: { type: Schema.Types.ObjectId, ref: 'ExamBooklet' },
    bookletSeriesPrefix: { type: String, trim: true, uppercase: true },
    bookletSerialNumber: { type: Number, min: 1 },
    dummyCode: { type: String, required: true, trim: true, uppercase: true },
    barcode: { type: String, required: true, trim: true, uppercase: true },
    attendanceStatus: {
      type: String,
      enum: ['present', 'absent', 'malpractice', 'withheld', 'unknown'],
      required: true,
      default: 'present',
    },
    assignedEvaluatorId: { type: Schema.Types.ObjectId, ref: 'Evaluator', index: true },
    evaluatorAllocationId: { type: Schema.Types.ObjectId, ref: 'EvaluatorAllocation' },
    bundleCode: { type: String, trim: true, uppercase: true },
    evaluationStatus: {
      type: String,
      enum: ['unassigned', 'assigned', 'marks_entered', 'verified', 'moderated', 'locked'],
      required: true,
      default: 'unassigned',
    },
    assignedAt: Date,
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examSessionId: 1, dummyCode: 1 },
  { name: 'uniq_script_dummy_code', unique: true },
);
schema.index(
  { collegeId: 1, examSessionId: 1, studentId: 1, courseId: 1 },
  { name: 'uniq_script_session_student_course', unique: true },
);
schema.index({ collegeId: 1, assignedEvaluatorId: 1, evaluationStatus: 1 });

export const ExamScript = model<IExamScript>('ExamScript', schema);
