import { Schema, model, Document, Types } from 'mongoose';
import type { IAudienceRule, INoticeAttachment } from '../juvi/Notice';

export type ExamNotificationCategory =
  | 'announcement'
  | 'registration_open'
  | 'registration_close'
  | 'late_registration'
  | 'fee_instructions'
  | 'timetable_release'
  | 'timetable_revision'
  | 'general';

export interface IExamNotificationRevision {
  revision: number;
  title: string;
  body: string;
  category: ExamNotificationCategory;
  status: string;
  noticeId?: Types.ObjectId;
  deliveryKey?: string;
  actorId?: Types.ObjectId;
  actorName: string;
  reason?: string;
  at: Date;
}

export interface IExamNotification extends Document {
  collegeId: Types.ObjectId;
  examSessionId: Types.ObjectId;
  title: string;
  body: string;
  category: ExamNotificationCategory;
  priority: 'routine' | 'important' | 'urgent';
  urgentReason?: string;
  status: 'draft' | 'approved' | 'publishing' | 'published' | 'archived';
  targetCriteria: {
    programmeIds: Types.ObjectId[];
    departmentIds: Types.ObjectId[];
    semesterIds: Types.ObjectId[];
  };
  audienceRules: IAudienceRule[];
  attachments: INoticeAttachment[];
  currentRevision: number;
  noticeId?: Types.ObjectId;
  deliveryKey?: string;
  approvedBy?: Types.ObjectId;
  approvedAt?: Date;
  publishedBy?: Types.ObjectId;
  publishedAt?: Date;
  createdBy?: Types.ObjectId;
  updatedBy?: Types.ObjectId;
  revisions: IExamNotificationRevision[];
}

const revisionSchema = new Schema<IExamNotificationRevision>(
  {
    revision: { type: Number, required: true },
    title: { type: String, required: true },
    body: { type: String, required: true },
    category: { type: String, required: true },
    status: { type: String, required: true },
    noticeId: { type: Schema.Types.ObjectId, ref: 'Notice' },
    deliveryKey: { type: String },
    actorId: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, required: true },
    reason: { type: String },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const schema = new Schema<IExamNotification>(
  {
    collegeId: { type: Schema.Types.ObjectId, required: true, index: true },
    examSessionId: { type: Schema.Types.ObjectId, ref: 'ExamSession', required: true, index: true },
    title: { type: String, required: true, trim: true, maxLength: 200 },
    body: { type: String, required: true, maxLength: 10000 },
    category: {
      type: String,
      enum: [
        'announcement',
        'registration_open',
        'registration_close',
        'late_registration',
        'fee_instructions',
        'timetable_release',
        'timetable_revision',
        'general',
      ],
      default: 'announcement',
    },
    priority: { type: String, enum: ['routine', 'important', 'urgent'], default: 'important' },
    urgentReason: { type: String, trim: true, maxLength: 300 },
    status: { type: String, enum: ['draft', 'approved', 'publishing', 'published', 'archived'], default: 'draft' },
    targetCriteria: {
      type: {
        programmeIds: { type: [Schema.Types.ObjectId], ref: 'Programme', default: [] },
        departmentIds: { type: [Schema.Types.ObjectId], ref: 'Department', default: [] },
        semesterIds: { type: [Schema.Types.ObjectId], ref: 'Semester', default: [] },
      },
      default: { programmeIds: [], departmentIds: [], semesterIds: [] },
      _id: false,
    },
    audienceRules: { type: Schema.Types.Mixed, default: [] },
    attachments: { type: Schema.Types.Mixed, default: [] },
    currentRevision: { type: Number, required: true, default: 1, min: 1 },
    noticeId: { type: Schema.Types.ObjectId, ref: 'Notice' },
    deliveryKey: { type: String },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    publishedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    revisions: { type: [revisionSchema], default: [] },
  },
  { timestamps: true, optimisticConcurrency: true },
);

schema.index({ collegeId: 1, examSessionId: 1, status: 1 });
schema.index(
  { collegeId: 1, deliveryKey: 1 },
  { unique: true, partialFilterExpression: { deliveryKey: { $type: 'string' } } },
);

export const ExamNotification = model<IExamNotification>('ExamNotification', schema);

