import { describe, it, expect } from 'vitest';
import { hasExamBranchAccess } from '../../../lib/examPermissions';
import { formatDateRange } from '../ExamSessionsPage';

describe('Examination Branch access rules (Phase 1)', () => {
  function makeChecker(perms: string[]) {
    return (module: string, action: string, subDomain?: string): boolean => {
      if (perms.includes('*:*') || perms.includes(`${module}:*`) || perms.includes(`${module}:${action}`)) {
        return true;
      }
      if (subDomain) return perms.includes(`${module}/${subDomain}:${action}`);
      return perms.some((p) => p.startsWith(`${module}/`) && p.endsWith(`:${action}`));
    };
  }

  it('grants access to Exam Controller, Principal, HOD, and Admin while blocking read-only/faculty personas', () => {
    expect(hasExamBranchAccess(makeChecker(['*:*']))).toBe(true);
    expect(hasExamBranchAccess(makeChecker(['academics:read', 'academics/exams:create']))).toBe(true);
    expect(hasExamBranchAccess(makeChecker(['academics:read', 'academics/results:approve']))).toBe(true);
    expect(hasExamBranchAccess(makeChecker(['academics:read', 'academics:update']))).toBe(true);

    // Restricted personas must return false
    expect(hasExamBranchAccess(makeChecker(['academics:read']))).toBe(false);
    expect(hasExamBranchAccess(makeChecker(['academics:read', 'academics/attendance:create', 'academics/marks:update']))).toBe(false);
    expect(hasExamBranchAccess(makeChecker(['academics:read', 'academics/course-offerings:create']))).toBe(false);
  });

  it('formats same-month, same-year, and cross-year session date ranges cleanly', () => {
    expect(formatDateRange('2027-01-12T00:00:00Z', '2027-01-18T00:00:00Z')).toMatch(/^12–18 Jan 2027$/);
    expect(formatDateRange('2026-11-10T00:00:00Z', '2026-12-05T00:00:00Z')).toMatch(/Nov\s*–\s*05 Dec 2026$/);
    expect(formatDateRange('2026-12-26T00:00:00Z', '2027-01-05T00:00:00Z')).toMatch(/2026\s*–\s*05 Jan 2027$/);
  });
});
