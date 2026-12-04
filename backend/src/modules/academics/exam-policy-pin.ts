import { Types } from 'mongoose';
import { AppError } from '../../middleware/errorHandler';
import { ExamSession, IExamSession } from '../../models/academic-ops/ExamSession';
import {
  ExamPolicy,
  ExamPolicyVersion,
  IExamPolicy,
  IExamPolicyVersion,
} from '../../models/academic-ops/ExamPolicy';
import { checkPolicySessionCompatibility } from './exam-policy-service';

export interface PinnedSessionPolicy {
  session: IExamSession & { _id: Types.ObjectId };
  policy: IExamPolicy & { _id: Types.ObjectId };
  version: IExamPolicyVersion & { _id: Types.ObjectId };
}

/**
 * Loads the immutable Examination Policy & pinned version governing an ExamSession.
 *
 * FAIL-CLOSED (Phase 2 H5): Operational workflows (registration, eligibility, fee
 * calculation, timetable publication, hall tickets) require an assigned policy with
 * a `published` or historically `superseded` version. Missing policies or `draft`
 * versions are rejected cleanly with HTTP 409.
 */
export async function loadPinnedSessionPolicy(
  collegeId: string,
  examSessionId: string,
): Promise<PinnedSessionPolicy> {
  if (!Types.ObjectId.isValid(examSessionId)) {
    throw new AppError(400, 'Invalid examination session identifier');
  }
  const session = await ExamSession.findOne({ _id: examSessionId, collegeId }).lean();
  if (!session) {
    throw new AppError(404, 'Examination session not found');
  }
  if (!session.examPolicyId) {
    throw new AppError(409, 'Examination session has no assigned Examination Policy');
  }

  const policy = await ExamPolicy.findOne({ _id: session.examPolicyId, collegeId }).lean();
  if (!policy) {
    throw new AppError(409, 'Assigned Examination Policy no longer exists');
  }

  let versionDoc: any = null;
  if (session.examPolicyVersion) {
    versionDoc = await ExamPolicyVersion.findOne({
      collegeId,
      policyId: policy._id,
      version: session.examPolicyVersion,
    }).lean();
  } else {
    throw new AppError(409, 'Examination session has no pinned policy version; bind an immutable version before operating');
  }

  if (!versionDoc || !['published', 'superseded'].includes(versionDoc.status)) {
    throw new AppError(
      409,
      'Assigned Examination Policy does not have a published immutable version; publish the policy first',
    );
  }

  const compatErr = checkPolicySessionCompatibility(policy, versionDoc, {
    examType: session.examType,
    regulationId: session.regulationId,
    programmeIds: session.programmeIds,
    departmentIds: session.departmentIds,
  });
  if (compatErr) {
    throw new AppError(409, compatErr);
  }

  return {
    session: session as unknown as IExamSession & { _id: Types.ObjectId },
    policy: policy as unknown as IExamPolicy & { _id: Types.ObjectId },
    version: versionDoc as unknown as IExamPolicyVersion & { _id: Types.ObjectId },
  };
}

