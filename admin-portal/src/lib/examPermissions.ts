export type PermissionChecker = (module: string, action: string, subDomain?: string) => boolean;

const EXAM_WRITE_SUBDOMAINS = ['exams', 'evaluation', 'results'] as const;
const EXAM_WRITE_ACTIONS = ['create', 'update', 'delete'] as const;

/**
 * AC7.1 — The Examination Branch sidebar entry is shown only to users who can
 * write or approve on `exams`, `evaluation`, or `results` (or hold module-wide
 * academics write via `academics:create` / `*:*`).
 *
 * Plain academics readers (faculty, students, parents, Registrar, TPO, IQAC,
 * Classroom Coordinator) and Course Coordinators return false.
 */
export function hasExamBranchAccess(hasPermission: PermissionChecker): boolean {
  if (hasPermission('academics', 'approve', 'results')) return true;
  return EXAM_WRITE_SUBDOMAINS.some((sub) =>
    EXAM_WRITE_ACTIONS.some((act) => hasPermission('academics', act, sub)),
  );
}
