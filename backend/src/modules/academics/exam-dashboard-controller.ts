import { Response, NextFunction } from 'express';
import { AuthRequest } from '../../middleware/authenticate';
import { getExamDashboard, ExamDashboardFilters } from './exam-dashboard-service';

export async function getExamDashboardCtrl(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const q = ((req as unknown as { validatedQuery?: ExamDashboardFilters }).validatedQuery ??
      req.query) as ExamDashboardFilters;
    res.json(await getExamDashboard(req.collegeId!, q, req.authScope));
  } catch (e) {
    next(e);
  }
}
