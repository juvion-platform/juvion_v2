import { describe, it, expect } from 'vitest';
import { hasExamBranchAccess } from '../../../lib/examPermissions';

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
});
