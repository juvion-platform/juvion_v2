import { Response, NextFunction } from 'express';
import { AuthRequest } from '../../middleware/authenticate';
import * as svc from './exam-policy-service';

const actor = (req: AuthRequest) => ({
  userId: req.user?.id,
  userName: req.user?.name || 'System',
});

export async function listExamPoliciesCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = req.query as Record<string, string | undefined>;
    const csvIds = (raw?: string) => (raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : undefined);
    res.json(
      await svc.listExamPolicies(req.collegeId!, {
        page: parseInt(q.page || '1', 10) || 1,
        limit: parseInt(q.limit || '20', 10) || 20,
        search: q.search,
        regulationId: q.regulationId,
        programmeId: q.programmeId,
        departmentId: q.departmentId,
        examType: q.examType,
        status: q.status,
        excludeRetired: q.excludeRetired === 'true',
        compatibleExamType: q.compatibleExamType,
        compatibleRegulationId: q.compatibleRegulationId,
        compatibleProgrammeIds: csvIds(q.compatibleProgrammeIds),
        compatibleDepartmentIds: csvIds(q.compatibleDepartmentIds),
      }),
    );
  } catch (e) {
    next(e);
  }
}

export async function getExamPolicyCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.getExamPolicy(req.collegeId!, req.params.id as string));
  } catch (e) {
    next(e);
  }
}

export async function getExamPolicyHistoryCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.getExamPolicyHistory(req.collegeId!, req.params.id as string));
  } catch (e) {
    next(e);
  }
}

export async function createExamPolicyCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await svc.createExamPolicy(req.collegeId!, req.body, actor(req)));
  } catch (e) {
    next(e);
  }
}

export async function updateExamPolicyVersionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await svc.updateExamPolicyVersion(
        req.collegeId!,
        req.params.id as string,
        req.params.versionId as string,
        req.body,
        actor(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function createNextPolicyVersionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await svc.createNextPolicyVersion(req.collegeId!, req.params.id as string, req.body, actor(req)));
  } catch (e) {
    next(e);
  }
}

export async function publishExamPolicyVersionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(
      await svc.publishExamPolicyVersion(
        req.collegeId!,
        req.params.id as string,
        req.params.versionId as string,
        actor(req),
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function archiveExamPolicyCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.archiveExamPolicy(req.collegeId!, req.params.id as string, actor(req)));
  } catch (e) {
    next(e);
  }
}

export async function deleteExamPolicyCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.deleteExamPolicy(req.collegeId!, req.params.id as string, actor(req)));
  } catch (e) {
    next(e);
  }
}
