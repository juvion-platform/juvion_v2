import { Response, NextFunction } from 'express';
import { AuthRequest } from '../../middleware/authenticate';
import * as svc from './exam-session-service';

const actor = (req: AuthRequest) => ({
  userId: req.user?.id,
  userName: req.user?.name || 'System',
});

export async function listExamSessionsCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = req.query as Record<string, string | undefined>;
    res.json(
      await svc.listExamSessions(
        req.collegeId!,
        {
          page: parseInt(q.page || '1', 10) || 1,
          limit: parseInt(q.limit || '20', 10) || 20,
          search: q.search,
          status: q.status,
          examType: q.examType,
          academicYearId: q.academicYearId,
          semesterId: q.semesterId,
          programmeId: q.programmeId,
          departmentId: q.departmentId,
          regulationId: q.regulationId,
        },
        req.authScope,
      ),
    );
  } catch (e) {
    next(e);
  }
}

export async function getExamSessionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.getExamSession(req.collegeId!, req.params.id as string, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function getExamSessionHistoryCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.getExamSessionHistory(req.collegeId!, req.params.id as string, req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function createExamSessionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.status(201).json(await svc.createExamSession(req.collegeId!, req.body, actor(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function updateExamSessionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.updateExamSession(req.collegeId!, req.params.id as string, req.body, actor(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function transitionExamSessionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const { targetStatus, reason } = req.body;
    res.json(await svc.transitionExamSession(req.collegeId!, req.params.id as string, targetStatus, reason, actor(req), req.authScope));
  } catch (e) {
    next(e);
  }
}

export async function deleteExamSessionCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    res.json(await svc.deleteExamSession(req.collegeId!, req.params.id as string, actor(req), req.authScope));
  } catch (e) {
    next(e);
  }
}
