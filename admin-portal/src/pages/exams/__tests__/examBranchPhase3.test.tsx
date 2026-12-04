import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('Examination Branch Phase 3 routes & pages wiring', () => {
  it('mounts Phase 3 Examination Branch routes and narrow Faculty Duties outside RequireExamBranchAccess', () => {
    const examsTsx = readFileSync(join(__dirname, '..', '..', 'Exams.tsx'), 'utf8');
    const academicsTsx = readFileSync(join(__dirname, '..', '..', 'Academics.tsx'), 'utf8');

    expect(examsTsx).toContain('path="seating"');
    expect(examsTsx).toContain('path="invigilation"');
    expect(examsTsx).toContain('path="hall-tickets"');
    expect(examsTsx).toContain('path="operations"');

    expect(academicsTsx).toContain('path="exam-duties"');
    expect(academicsTsx).toContain('FacultyExamDutiesPage');
    expect(academicsTsx).not.toContain('RequireExamBranchAccess');
  });
});
