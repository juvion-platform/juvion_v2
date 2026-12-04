import { Schema, model, Document, Types } from 'mongoose';

export type ExamSessionType =
  | 'regular'
  | 'supplementary'
  | 'improvement'
  | 'mid'
  | 'internal'
  | 'practical';

export type ExamSessionStatus =
  | 'draft'
  | 'registration_open'
  | 'registration_closed'
  | 'active'
  | 'completed'
  | 'archived';

/**
 * Controlled lifecycle state machine for ExamSession.
 * Structural edits (`PUT`) are restricted to `draft`; moving across operational
 * phases uses explicit transitions so dates, policy pins and audit logs stay intact.
 */
export const ALLOWED_SESSION_TRANSITIONS: Record<ExamSessionStatus, readonly ExamSessionStatus[]> = {
  draft: ['registration_open', 'archived'],
  registration_open: ['registration_closed', 'draft'],
  registration_closed: ['active', 'registration_open'],
  active: ['completed'],
  completed: ['archived'],
  archived: [],
};

export interface IExamSession extends Document {
  collegeId: Types.ObjectId;
  code: string;
  name: string;
  examType: ExamSessionType;
  academicYearId: Types.ObjectId;
  semesterIds: Types.ObjectId[];
  programmeIds: Types.ObjectId[];
  departmentIds: Types.ObjectId[];
  regulationId?: Types.ObjectId;
  examPolicyId?: Types.ObjectId;
  examPolicyVersion?: number;
  registrationOpenAt: Date;
  registrationCloseAt: Date;
  lateRegistrationCloseAt?: Date;
  examStartDate: Date;
  examEndDate: Date;
  status: ExamSessionStatus;
  isLegacyBackfill?: boolean;
  isDemoData?: boolean;
  notes?: string;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IExamSession>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true },
    examType: {
      type: String,
      enum: ['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical'],
      required: true,
    },
    academicYearId: { type: Schema.Types.ObjectId, ref: 'AcademicYear', required: true },
    semesterIds: [{ type: Schema.Types.ObjectId, ref: 'Semester' }],
    programmeIds: [{ type: Schema.Types.ObjectId, ref: 'Programme' }],
    departmentIds: [{ type: Schema.Types.ObjectId, ref: 'Department' }],
    regulationId: { type: Schema.Types.ObjectId, ref: 'Regulation' },
    examPolicyId: { type: Schema.Types.ObjectId, ref: 'ExamPolicy' },
    examPolicyVersion: { type: Number, min: 1 },
    registrationOpenAt: { type: Date, required: true },
    registrationCloseAt: { type: Date, required: true },
    lateRegistrationCloseAt: { type: Date },
    examStartDate: { type: Date, required: true },
    examEndDate: { type: Date, required: true },
    status: {
      type: String,
      enum: ['draft', 'registration_open', 'registration_closed', 'active', 'completed', 'archived'],
      default: 'draft',
    },
    isLegacyBackfill: { type: Boolean, default: false },
    isDemoData: { type: Boolean, default: false },
    notes: { type: String, trim: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

schema.index({ collegeId: 1, code: 1 }, { unique: true });
schema.index({ collegeId: 1, status: 1, academicYearId: 1 });
schema.index({ collegeId: 1, examStartDate: 1 });
schema.index({ collegeId: 1, examPolicyId: 1, examPolicyVersion: 1 });

export const ExamSession = model<IExamSession>('ExamSession', schema);
