import { describe, it, expect } from 'vitest';
import { hasExamBranchAccess } from '../../../lib/examPermissions';

describe('Examination Branch Phase 2 RBAC UI gating', () => {
  const mk = (grants: string[]) => (mod: string, action: string, sub?: string) => {
    if (grants.includes('*:*') || grants.includes(`${mod}:*`) || grants.includes(`${mod}:${action}`)) return true;
    if (sub) return grants.includes(`${mod}/${sub}:${action}`);
    return grants.some((g) => g.startsWith(`${mod}/`) && g.endsWith(`:${action}`));
  };

  it('distinguishes Exam Controller write vs Principal approval capabilities', () => {
    const coe = mk(['academics:read', 'academics/exams:create', 'academics/exams:update', 'academics/exams:delete']);
    const principal = mk(['academics:read', 'academics/exams:approve', 'academics/results:approve']);

    expect(hasExamBranchAccess(coe)).toBe(true);
    expect(coe('academics', 'create', 'exams')).toBe(true);
    expect(coe('academics', 'approve', 'exams')).toBe(false);

    expect(hasExamBranchAccess(principal)).toBe(true);
    expect(principal('academics', 'approve', 'exams')).toBe(true);
    expect(principal('academics', 'create', 'exams')).toBe(false);
  });
});

