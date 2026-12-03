import { Schema, model, Document } from 'mongoose';

export interface IGradeCard extends Document {
  collegeId: Schema.Types.ObjectId;
  studentId: Schema.Types.ObjectId; semesterId: Schema.Types.ObjectId; courseId: Schema.Types.ObjectId; internalMarks: number; externalMarks: number; totalMarks: number; grade: string; gradePoints: number; credits: number; result: string;
  examSessionId?: Schema.Types.ObjectId;
  internalMax?: number;
  externalMax?: number;
  totalMax?: number;
  percentage?: number;
  markStatus?: 'present' | 'absent' | 'withheld' | 'malpractice' | 'not_entered';
  attemptType?: 'regular' | 'supplementary' | 'improvement';
  attemptNumber?: number;
  policyId?: Schema.Types.ObjectId;
  policyVersion?: number;
  resultVersion?: number;
  isAuditExcluded?: boolean;
}

const schema = new Schema<IGradeCard>({
  collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
  studentId: { type: Schema.Types.ObjectId, ref: 'Student', required: true },
  semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
  courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
  internalMarks: { type: Number, required: true },
  externalMarks: { type: Number, required: true },
  totalMarks: { type: Number, required: true },
  grade: { type: String, required: true },
  gradePoints: { type: Number, required: true },
  credits: { type: Number, required: true },
  result: { type: String, enum: ['pass', 'fail', 'absent', 'withheld', 'malpractice', 'incomplete'], required: true },
  examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', index: true },
  internalMax: { type: Number },
  externalMax: { type: Number },
  totalMax: { type: Number },
  percentage: { type: Number },
  markStatus: { type: String, enum: ['present', 'absent', 'withheld', 'malpractice', 'not_entered'] },
  attemptType: { type: String, enum: ['regular', 'supplementary', 'improvement'], default: 'regular' },
  attemptNumber: { type: Number, default: 1, min: 1 },
  policyId: { type: Schema.Types.ObjectId, ref: 'ExamPolicy' },
  policyVersion: { type: Number, min: 1 },
  resultVersion: { type: Number, min: 1 },
  isAuditExcluded: { type: Boolean, default: false },
}, { timestamps: true });

schema.index({ collegeId: 1, studentId: 1, semesterId: 1 });
schema.index(
  { collegeId: 1, examSessionId: 1, studentId: 1, courseId: 1 },
  { unique: true, partialFilterExpression: { examSessionId: { $type: 'objectId' } }, name: 'uniq_grade_card_sess_stu_course' },
);

export const GradeCard = model<IGradeCard>('GradeCard', schema);
