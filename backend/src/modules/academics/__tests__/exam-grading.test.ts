import { describe, it, expect } from 'vitest';
import { computeGrade, computeSGPA } from '../service';

/**
 * 012 Phase 0 — grade-band regressions. The scale is the existing fallback
 * (DEFAULT_GRADING_SCALE shape); the authoritative engine replaces it in Phase 5
 * with the same "highest lower bound met" rule tested here.
 */
const SCALE = [
  { grade: 'O', minMarks: 90, maxMarks: 100, gradePoints: 10 },
  { grade: 'A+', minMarks: 80, maxMarks: 89, gradePoints: 9 },
  { grade: 'A', minMarks: 70, maxMarks: 79, gradePoints: 8 },
  { grade: 'B+', minMarks: 60, maxMarks: 69, gradePoints: 7 },
  { grade: 'B', minMarks: 50, maxMarks: 59, gradePoints: 6 },
  { grade: 'C', minMarks: 40, maxMarks: 49, gradePoints: 5 },
  { grade: 'F', minMarks: 0, maxMarks: 39, gradePoints: 0 },
];
const PASS = { internalMin: 40, externalMin: 40, totalMin: 40 };
const grade = (pct: number) => computeGrade(pct, 40, 40, 60, 60, SCALE, PASS);

describe('computeGrade band selection', () => {
  it('gives 89.5 % the band whose lower bound it meets (was F through the 89–90 gap)', () => {
    expect(grade(89.5)).toEqual({ grade: 'A+', gradePoints: 9, result: 'pass' });
  });

  it.each([
    [90, 'O'], [89.99, 'A+'], [80, 'A+'], [79.5, 'A'], [69.01, 'B+'], [59.9, 'B'], [49.5, 'C'], [40, 'C'],
  ])('%s %% → %s', (pct, letter) => {
    expect(grade(pct).grade).toBe(letter);
  });

  it('does not depend on the order the scale is stored in', () => {
    const shuffled = [...SCALE].reverse();
    expect(computeGrade(85.5, 40, 40, 60, 60, shuffled, PASS).grade).toBe('A+');
  });

  it('still fails on the passing criteria before looking at bands', () => {
    expect(computeGrade(75, 10, 40, 60, 60, SCALE, PASS)).toEqual({ grade: 'F', gradePoints: 0, result: 'fail' });
    expect(computeGrade(39.9, 40, 40, 60, 60, SCALE, PASS).result).toBe('fail');
  });
});

describe('computeSGPA', () => {
  it('weights by credits and skips zero-credit courses', () => {
    expect(computeSGPA([{ gradePoints: 10, credits: 4 }, { gradePoints: 0, credits: 3 }, { gradePoints: 9, credits: 0 }])).toBe(5.71);
  });
});
