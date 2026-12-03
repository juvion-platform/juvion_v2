import { describe, it, expect } from 'vitest';
import {
  resolveGradingScale,
  applyFractionalRule,
  computeCourseOutcome,
  selectCountedCourseAttempt,
  computeTermAndCumulativeMetrics,
  type GradingPolicyConfig,
} from '../exam-grading-engine';

const DEMO_POLICY: GradingPolicyConfig = {
  maxMarks: 100,
  internalWeightage: 30,
  externalWeightage: 70,
  practicalWeightage: 0,
  internalMinPercent: 35,
  externalMinPercent: 35,
  overallMinPercent: 40,
  fractionalMarksRule: 'nearest',
  roundingPrecision: 2,
  attemptSelection: 'best',
  failedCreditTreatment: 'include_zero_gp',
  excludeAuditCredits: true,
  gradeTemplateSnapshot: {
    name: 'CBCS 10-Point',
    scheme: 'absolute',
    basis: 'percentage',
    bands: [
      { letter: 'O', minValue: 90, gradePoint: 10 },
      { letter: 'A+', minValue: 80, gradePoint: 9 },
      { letter: 'A', minValue: 70, gradePoint: 8 },
      { letter: 'B+', minValue: 60, gradePoint: 7 },
      { letter: 'B', minValue: 50, gradePoint: 6 },
      { letter: 'C', minValue: 40, gradePoint: 5 },
      { letter: 'F', minValue: 0, gradePoint: 0 },
    ],
  },
};

describe('Phase 5 — Authoritative Policy-Driven Grading Engine (AC15.1)', () => {
  it('enforces grade-scale precedence: policy snapshot -> regulation fallback -> default fallback', () => {
    const fromSnap = resolveGradingScale(DEMO_POLICY, {
      gradingScale: [{ grade: 'X', minMarks: 50, gradePoints: 9 }],
    });
    expect(fromSnap.source).toBe('policy_snapshot');
    expect(fromSnap.bands[0]?.letter).toBe('O');

    const fromReg = resolveGradingScale({}, {
      gradingScale: [{ grade: 'S', minMarks: 85, gradePoints: 10 }],
    });
    expect(fromReg.source).toBe('regulation_fallback');
    expect(fromReg.bands[0]?.letter).toBe('S');

    const fromDef = resolveGradingScale({}, {});
    expect(fromDef.source).toBe('default_fallback');
    expect(fromDef.bands.length).toBeGreaterThanOrEqual(7);
  });

  it('applies fractional rounding rules (nearest, ceiling, floor, exact)', () => {
    expect(applyFractionalRule(74.346, 'nearest', 2)).toBe(74.35);
    expect(applyFractionalRule(74.341, 'ceiling', 2)).toBe(74.35);
    expect(applyFractionalRule(74.349, 'floor', 2)).toBe(74.34);
    expect(applyFractionalRule(74.12349, 'exact', 2)).toBe(74.1235);
  });

  it('weights internal/external components, checks component minimums, and distinguishes 0-present (F) vs absent (AB) vs withheld/malpractice/incomplete', () => {
    const scale = resolveGradingScale(DEMO_POLICY);

    // 27/30 internal (90%), 56/70 external (80%) -> 83 total -> A+ (9 gp)
    const passCourse = computeCourseOutcome(
      {
        courseId: 'C1',
        credits: 4,
        internalMarks: 27,
        internalMax: 30,
        externalMarks: 56,
        externalMax: 70,
        markStatus: 'present',
      },
      DEMO_POLICY,
      scale,
    );
    expect(passCourse.totalMarks).toBe(83);
    expect(passCourse.grade).toBe('A+');
    expect(passCourse.gradePoints).toBe(9);
    expect(passCourse.result).toBe('pass');

    // Fails external min threshold despite 50% overall -> F (0 gp)
    const extMinFail = computeCourseOutcome(
      {
        courseId: 'C2',
        credits: 3,
        internalMarks: 28,
        internalMax: 30,
        externalMarks: 22, // 31.4% < 35%
        externalMax: 70,
        markStatus: 'present',
      },
      DEMO_POLICY,
      scale,
    );
    expect(extMinFail.grade).toBe('F');
    expect(extMinFail.gradePoints).toBe(0);
    expect(extMinFail.result).toBe('fail');

    // Zero marks with status='present' -> F (NOT AB)
    const zeroFail = computeCourseOutcome(
      {
        courseId: 'C3',
        credits: 3,
        internalMarks: 20,
        internalMax: 30,
        externalMarks: 0,
        externalMax: 70,
        markStatus: 'present',
      },
      DEMO_POLICY,
      scale,
    );
    expect(zeroFail.grade).toBe('F');
    expect(zeroFail.result).toBe('fail');

    // Explicit statuses
    expect(computeCourseOutcome({ courseId: 'C4', credits: 3, internalMarks: 20, internalMax: 30, externalMarks: 0, externalMax: 70, markStatus: 'absent' }, DEMO_POLICY, scale)).toMatchObject({ grade: 'AB', result: 'absent', gradePoints: 0 });
    expect(computeCourseOutcome({ courseId: 'C5', credits: 3, internalMarks: 20, internalMax: 30, externalMarks: 50, externalMax: 70, markStatus: 'withheld' }, DEMO_POLICY, scale)).toMatchObject({ grade: 'WH', result: 'withheld', gradePoints: 0 });
    expect(computeCourseOutcome({ courseId: 'C6', credits: 3, internalMarks: 20, internalMax: 30, externalMarks: 50, externalMax: 70, markStatus: 'malpractice' }, DEMO_POLICY, scale)).toMatchObject({ grade: 'MP', result: 'malpractice', gradePoints: 0 });
    expect(computeCourseOutcome({ courseId: 'C7', credits: 3, internalMarks: 20, internalMax: 30, externalMarks: 0, externalMax: 70, markStatus: 'not_entered' }, DEMO_POLICY, scale)).toMatchObject({ grade: 'INC', result: 'incomplete', gradePoints: 0 });
  });

  it('computes SGPA & CGPA under failed-credit inclusion/exclusion, audit exclusion, and best-vs-latest attempt selection', () => {
    const scale = resolveGradingScale(DEMO_POLICY);
    const c1 = computeCourseOutcome({ courseId: 'C1', credits: 4, internalMarks: 27, internalMax: 30, externalMarks: 56, externalMax: 70, markStatus: 'present' }, DEMO_POLICY, scale); // gp 9
    const c2Fail = computeCourseOutcome({ courseId: 'C2', credits: 3, internalMarks: 15, internalMax: 30, externalMarks: 10, externalMax: 70, markStatus: 'present' }, DEMO_POLICY, scale); // gp 0
    const audit = computeCourseOutcome({ courseId: 'CAUD', credits: 2, courseType: 'audit', internalMarks: 25, internalMax: 30, externalMarks: 60, externalMax: 70, markStatus: 'present' }, DEMO_POLICY, scale);

    // Term SGPA with include_zero_gp & audit excluded: (9*4 + 0*3) / (4+3) = 36 / 7 = 5.14
    const termInclude = computeTermAndCumulativeMetrics([c1, c2Fail, audit], [c1, c2Fail, audit], DEMO_POLICY);
    expect(termInclude.sgpa).toBe(5.14);
    expect(termInclude.cgpa).toBe(5.14);
    expect(termInclude.totalCreditsRegistered).toBe(7);
    expect(termInclude.totalCreditsEarned).toBe(4);
    expect(termInclude.backlogs).toBe(1);
    expect(termInclude.result).toBe('fail');

    // Configurable alternative: exclude_denominator -> 36 / 4 = 9.00
    const termExclude = computeTermAndCumulativeMetrics([c1, c2Fail, audit], [c1, c2Fail, audit], {
      ...DEMO_POLICY,
      failedCreditTreatment: 'exclude_denominator',
    });
    expect(termExclude.sgpa).toBe(9);
    expect(termExclude.cgpa).toBe(9);

    // Supplementary clears C2 with 8 GP, while improvement lowers C1 to 7 GP -> 'best' keeps 9, 'latest' uses 7
    const c1ImprLower = { courseId: 'C1', credits: 4, gradePoints: 7, result: 'pass', attemptNumber: 2 };
    const c2SupplePass = { courseId: 'C2', credits: 3, gradePoints: 8, result: 'pass', attemptNumber: 2 };
    expect(selectCountedCourseAttempt([c1, c1ImprLower], 'best')?.gradePoints).toBe(9);
    expect(selectCountedCourseAttempt([c1, c1ImprLower], 'latest')?.gradePoints).toBe(7);

    // Cumulative with C1 (best 9) & C2 cleared (8): (9*4 + 8*3) / 7 = 60 / 7 = 8.57
    const cumBest = computeTermAndCumulativeMetrics(
      [c1, { ...c2SupplePass, ...c2Fail, gradePoints: 8, grade: 'A', result: 'pass' } as any],
      [c1, c1ImprLower, c2Fail, c2SupplePass],
      { ...DEMO_POLICY, attemptSelection: 'best' },
    );
    expect(cumBest.cgpa).toBe(8.57);

    // Cumulative with C1 (latest 7) & C2 (8): (7*4 + 8*3) / 7 = 52 / 7 = 7.43
    const cumLatest = computeTermAndCumulativeMetrics(
      [c1],
      [c1, c1ImprLower, c2Fail, c2SupplePass],
      { ...DEMO_POLICY, attemptSelection: 'latest' },
    );
    expect(cumLatest.cgpa).toBe(7.43);
  });
});
