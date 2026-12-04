import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('Examination Branch Phase 4 routes & pages wiring', () => {
  it('mounts Phase 4 Question Papers & Evaluation routes under Exams.tsx and Faculty Exam Duties', () => {
    const examsTsx = readFileSync(join(__dirname, '..', '..', 'Exams.tsx'), 'utf8');
    const facultyDutiesTsx = readFileSync(join(__dirname, '..', '..', 'academics', 'FacultyExamDutiesPage.tsx'), 'utf8');

    expect(examsTsx).toContain('path="question-papers"');
    expect(examsTsx).toContain('path="evaluation"');
    expect(examsTsx).toContain('ExamQuestionPapersPage');
    expect(examsTsx).toContain('ExamEvaluationPage');

    expect(facultyDutiesTsx).toContain('listMyQuestionPapers');
    expect(facultyDutiesTsx).toContain('listMyMaskedScripts');
  });
});
