import { Schema, model, Document, Types } from 'mongoose';

export type EvaluatorAllocationStatus = 'assigned' | 'in_progress' | 'completed' | 'revoked';

/**
 * EvaluatorAllocation — assigns a bundle of anonymous ExamScripts for a session + course
 * to an approved Evaluator while enforcing conflict checks, workload caps, and honorarium rates.
 */
export interface IEvaluatorAllocation extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  semesterId: Types.ObjectId;
  courseId: Types.ObjectId;
  evaluatorId: Types.ObjectId;
  bundleCode: string;
  scriptIds: Types.ObjectId[];
  assignedCount: number;
  completedCount: number;
  workloadCap: number;
  honorariumPerScriptSnapshot: number;
  estimatedHonorarium: number;
  conflictOverridden: boolean;
  conflictOverrideReason?: string;
  status: EvaluatorAllocationStatus;
  assignedBy?: Types.ObjectId;
  assignedByName: string;
  assignedAt: Date;
  dueDate?: Date;
  notes?: string;
  metadata?: Record<string, unknown>;
}

const schema = new Schema<IEvaluatorAllocation>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'Semester', required: true },
    courseId: { type: Schema.Types.ObjectId, ref: 'Course', required: true },
    evaluatorId: { type: Schema.Types.ObjectId, ref: 'Evaluator', required: true, index: true },
    bundleCode: { type: String, required: true, trim: true, uppercase: true },
    scriptIds: { type: [Schema.Types.ObjectId], ref: 'ExamScript', default: [] },
    assignedCount: { type: Number, required: true, min: 0, default: 0 },
    completedCount: { type: Number, required: true, min: 0, default: 0 },
    workloadCap: { type: Number, required: true, min: 1, default: 200 },
    honorariumPerScriptSnapshot: { type: Number, required: true, min: 0, default: 0 },
    estimatedHonorarium: { type: Number, required: true, min: 0, default: 0 },
    conflictOverridden: { type: Boolean, default: false },
    conflictOverrideReason: { type: String, trim: true },
    status: {
      type: String,
      enum: ['assigned', 'in_progress', 'completed', 'revoked'],
      required: true,
      default: 'assigned',
    },
    assignedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    assignedByName: { type: String, required: true, trim: true },
    assignedAt: { type: Date, default: Date.now },
    dueDate: Date,
    notes: { type: String, trim: true },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);

schema.index(
  { collegeId: 1, examSessionId: 1, courseId: 1, bundleCode: 1 },
  { name: 'uniq_eval_alloc_bundle', unique: true },
);

export const EvaluatorAllocation = model<IEvaluatorAllocation>('EvaluatorAllocation', schema);
