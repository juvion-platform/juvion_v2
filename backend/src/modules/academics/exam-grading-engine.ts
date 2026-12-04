export type FractionalMarksRule = 'nearest' | 'ceiling' | 'floor' | 'exact';
export type AttemptSelectionRule = 'best' | 'latest';
export type FailedCreditTreatment = 'include_zero_gp' | 'exclude_denominator';
export type CourseMarkStatus = 'present' | 'absent' | 'withheld' | 'malpractice' | 'not_entered';
export type CourseResultStatus = 'pass' | 'fail' | 'absent' | 'withheld' | 'malpractice' | 'incomplete';

export interface GradeScaleBand {
  letter: string;
  minValue: number;
  gradePoint: number;
  remark?: string;
}

export interface ResolvedGradingScale {
  source: 'policy_snapshot' | 'regulation_fallback' | 'default_fallback';
  scheme: 'absolute' | 'relative';
  basis: 'marks' | 'percentage';
  maxMarks?: number;
  bands: GradeScaleBand[];
}

export interface GradingPolicyConfig {
  maxMarks?: number;
  internalWeightage?: number;
  externalWeightage?: number;
  practicalWeightage?: number;
  internalMinPercent?: number;
  externalMinPercent?: number;
  overallMinPercent?: number;
  fractionalMarksRule?: FractionalMarksRule;
  roundingPrecision?: number;
  attemptSelection?: AttemptSelectionRule;
  failedCreditTreatment?: FailedCreditTreatment;
  excludeAuditCredits?: boolean;
  gradeTemplateSnapshot?: {
    name?: string;
    scheme?: 'absolute' | 'relative';
    basis?: 'marks' | 'percentage';
    maxMarks?: number;
    bands?: Array<{ letter: string; minValue: number; gradePoint?: number; remark?: string }>;
  };
}

export interface LegacyRegulationScaleInput {
  gradingScale?: Array<{ grade: string; minMarks: number; maxMarks?: number; gradePoints: number }>;
  passingCriteria?: { internalMin?: number; externalMin?: number; totalMin?: number };
}

export interface CourseScoreInput {
  courseId: string;
  courseCode?: string;
  courseName?: string;
  courseType?: string;
  credits: number;
  internalMarks: number;
  internalMax: number;
  externalMarks: number;
  externalMax: number;
  practicalMarks?: number;
  practicalMax?: number;
  markStatus: CourseMarkStatus;
  attemptType?: 'regular' | 'supplementary' | 'improvement';
  attemptNumber?: number;
}

export interface ComputedCourseOutcome {
  courseId: string;
  courseCode?: string;
  courseName?: string;
  courseType?: string;
  credits: number;
  internalMarks: number;
  internalMax: number;
  externalMarks: number;
  externalMax: number;
  practicalMarks?: number;
  practicalMax?: number;
  totalMarks: number;
  totalMax: number;
  percentage: number;
  grade: string;
  gradePoints: number;
  markStatus: CourseMarkStatus;
  result: CourseResultStatus;
  attemptType: 'regular' | 'supplementary' | 'improvement';
  attemptNumber: number;
  isAuditExcluded: boolean;
}

export interface CumulativeAttemptSummary {
  courseId: string;
  credits: number;
  courseType?: string;
  gradePoints: number;
  result: CourseResultStatus | string;
  attemptNumber?: number;
  isAuditExcluded?: boolean;
}

export const DEFAULT_GRADING_BANDS: GradeScaleBand[] = [
  { letter: 'O', minValue: 90, gradePoint: 10 },
  { letter: 'A+', minValue: 80, gradePoint: 9 },
  { letter: 'A', minValue: 70, gradePoint: 8 },
  { letter: 'B+', minValue: 60, gradePoint: 7 },
  { letter: 'B', minValue: 50, gradePoint: 6 },
  { letter: 'C', minValue: 40, gradePoint: 5 },
  { letter: 'F', minValue: 0, gradePoint: 0 },
];

/**
 * Resolves the active grading scale strictly following §3.1 precedence:
 * 1. Pinned ExamPolicyVersion.gradeTemplateSnapshot
 * 2. Course Regulation.gradingScale (legacy read-only fallback)
 * 3. Built-in default scale
 */
export function resolveGradingScale(
  policy?: GradingPolicyConfig | null,
  regulation?: LegacyRegulationScaleInput | null,
): ResolvedGradingScale {
  const snap = policy?.gradeTemplateSnapshot;
  if (snap?.bands && snap.bands.length > 0) {
    return {
      source: 'policy_snapshot',
      scheme: snap.scheme ?? 'absolute',
      basis: snap.basis ?? 'percentage',
      maxMarks: snap.maxMarks ?? policy?.maxMarks,
      bands: snap.bands.map((b) => ({
        letter: b.letter,
        minValue: Number(b.minValue),
        gradePoint: Number(b.gradePoint ?? 0),
        remark: b.remark,
      })),
    };
  }

  if (regulation?.gradingScale && regulation.gradingScale.length > 0) {
    return {
      source: 'regulation_fallback',
      scheme: 'absolute',
      basis: 'percentage',
      bands: regulation.gradingScale.map((g) => ({
        letter: g.grade,
        minValue: Number(g.minMarks),
        gradePoint: Number(g.gradePoints),
      })),
    };
  }

  return {
    source: 'default_fallback',
    scheme: 'absolute',
    basis: 'percentage',
    bands: [...DEFAULT_GRADING_BANDS],
  };
}

export function applyFractionalRule(
  value: number,
  rule: FractionalMarksRule = 'nearest',
  precision = 2,
): number {
  if (!Number.isFinite(value)) return 0;
  if (rule === 'exact') return Number(value.toFixed(4));
  const safePrec = Math.min(4, Math.max(0, Math.floor(precision)));
  const factor = Math.pow(10, safePrec);
  const stabilized = Number((value * factor).toFixed(8));
  if (rule === 'ceiling') return Math.ceil(stabilized) / factor;
  if (rule === 'floor') return Math.floor(stabilized) / factor;
  return Math.round(stabilized) / factor;
}

/**
 * Pure grading computation for one course enrollment attempt from pinned ExamPolicyVersion.
 */
export function computeCourseOutcome(
  input: CourseScoreInput,
  policy: GradingPolicyConfig,
  scale: ResolvedGradingScale,
): ComputedCourseOutcome {
  const excludeAudit = policy.excludeAuditCredits ?? true;
  const isAuditExcluded = excludeAudit && (input.courseType === 'audit' || input.credits <= 0);
  const attemptType = input.attemptType ?? 'regular';
  const attemptNumber = Math.max(1, Number(input.attemptNumber ?? 1));

  const rule: FractionalMarksRule = policy.fractionalMarksRule ?? 'nearest';
  const precision = Number(policy.roundingPrecision ?? 2);
  const policyMax = Math.max(1, Number(policy.maxMarks ?? 100));

  const wInt = Number(policy.internalWeightage ?? 30);
  const wExt = Number(policy.externalWeightage ?? 70);
  const wPrac = Number(policy.practicalWeightage ?? 0);

  const hasInternal = input.internalMax > 0 && wInt > 0;
  const hasExternal = input.externalMax > 0 && wExt > 0;
  const hasPractical = Boolean(input.practicalMax && input.practicalMax > 0 && wPrac > 0);

  const activeWeightSum =
    (hasInternal ? wInt : 0) +
    (hasExternal ? wExt : 0) +
    (hasPractical ? wPrac : 0);

  const rawIntPct = input.internalMax > 0 ? (input.internalMarks / input.internalMax) * 100 : 100;
  const rawExtPct = input.externalMax > 0 ? (input.externalMarks / input.externalMax) * 100 : 100;
  const rawPracPct =
    input.practicalMax && input.practicalMax > 0
      ? ((input.practicalMarks ?? 0) / input.practicalMax) * 100
      : 100;

  let weightedMarks = 0;
  let totalMax = policyMax;

  if (activeWeightSum > 0) {
    const intContrib = hasInternal ? (rawIntPct / 100) * (wInt / activeWeightSum) * policyMax : 0;
    const extContrib = hasExternal ? (rawExtPct / 100) * (wExt / activeWeightSum) * policyMax : 0;
    const pracContrib = hasPractical ? (rawPracPct / 100) * (wPrac / activeWeightSum) * policyMax : 0;
    weightedMarks = intContrib + extContrib + pracContrib;
  } else {
    totalMax = Math.max(1, input.internalMax + input.externalMax + (input.practicalMax ?? 0));
    weightedMarks = input.internalMarks + input.externalMarks + (input.practicalMarks ?? 0);
  }

  const totalMarks = applyFractionalRule(weightedMarks, rule, precision);
  const percentage = applyFractionalRule((weightedMarks / totalMax) * 100, rule, 2);

  if (input.markStatus === 'not_entered') {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: 'INC',
      gradePoints: 0,
      result: 'incomplete',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }
  if (input.markStatus === 'withheld') {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: 'WH',
      gradePoints: 0,
      result: 'withheld',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }
  if (input.markStatus === 'malpractice') {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: 'MP',
      gradePoints: 0,
      result: 'malpractice',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }
  if (input.markStatus === 'absent') {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: 'AB',
      gradePoints: 0,
      result: 'absent',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }

  // `present` status (explicit 0 marks stays `present` -> fails via min thresholds as 'F')
  const internalMin = Number(policy.internalMinPercent ?? 0);
  const externalMin = Number(policy.externalMinPercent ?? 35);
  const overallMin = Number(policy.overallMinPercent ?? 40);

  const failsComponent =
    (input.internalMax > 0 && rawIntPct < internalMin) ||
    (input.externalMax > 0 && rawExtPct < externalMin) ||
    percentage < overallMin;

  if (failsComponent) {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: 'F',
      gradePoints: 0,
      result: 'fail',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }

  const metricForBand = scale.basis === 'marks' ? totalMarks : percentage;
  const matched = [...scale.bands]
    .sort((a, b) => b.minValue - a.minValue)
    .find((b) => metricForBand >= b.minValue);

  if (!matched || matched.gradePoint <= 0) {
    return {
      ...input,
      totalMarks,
      totalMax,
      percentage,
      grade: matched?.letter ?? 'F',
      gradePoints: Number(matched?.gradePoint ?? 0),
      result: 'fail',
      attemptType,
      attemptNumber,
      isAuditExcluded,
    };
  }

  return {
    ...input,
    totalMarks,
    totalMax,
    percentage,
    grade: matched.letter,
    gradePoints: Number(matched.gradePoint),
    result: 'pass',
    attemptType,
    attemptNumber,
    isAuditExcluded,
  };
}

/**
 * Reduces multiple attempts for the same course into the single counted attempt.
 * Per plan §2:
 * - 'best': highest gradePoint (ties go to later attempt)
 * - 'latest': highest chronological attemptNumber (last entry in list wins ties)
 */
export function selectCountedCourseAttempt(
  attempts: CumulativeAttemptSummary[],
  attemptSelection: AttemptSelectionRule = 'best',
): CumulativeAttemptSummary | null {
  if (attempts.length === 0) return null;
  if (attemptSelection === 'latest') {
    let latest = attempts[0]!;
    for (let i = 1; i < attempts.length; i++) {
      const cand = attempts[i]!;
      const curNum = latest.attemptNumber ?? i;
      const candNum = cand.attemptNumber ?? i + 1;
      if (candNum >= curNum) latest = cand;
    }
    return latest;
  }

  let best = attempts[0]!;
  for (let i = 1; i < attempts.length; i++) {
    const cand = attempts[i]!;
    if (cand.gradePoints > best.gradePoints) {
      best = cand;
    } else if (cand.gradePoints === best.gradePoints) {
      const curNum = best.attemptNumber ?? i;
      const candNum = cand.attemptNumber ?? i + 1;
      if (candNum >= curNum) best = cand;
    }
  }
  return best;
}

export function computeGPAFromEntries(
  entries: Array<{ gradePoints: number; credits: number; result: string; isAuditExcluded?: boolean; courseType?: string }>,
  policy: Pick<GradingPolicyConfig, 'failedCreditTreatment' | 'excludeAuditCredits'>,
): number {
  const excludeAudit = policy.excludeAuditCredits ?? true;
  const failedTreatment: FailedCreditTreatment = policy.failedCreditTreatment ?? 'include_zero_gp';

  let numerator = 0;
  let denominator = 0;
  for (const e of entries) {
    if (excludeAudit && (e.isAuditExcluded || e.courseType === 'audit' || e.credits <= 0)) continue;
    const passed = e.result === 'pass';
    if (!passed && failedTreatment === 'exclude_denominator') continue;
    numerator += (passed ? e.gradePoints : 0) * e.credits;
    denominator += e.credits;
  }

  if (denominator <= 0) return 0;
  return Number((numerator / denominator).toFixed(2));
}

export interface TermAndCumulativeResult {
  sgpa: number;
  cgpa: number;
  totalCreditsRegistered: number;
  totalCreditsEarned: number;
  backlogs: number;
  withheldCount: number;
  malpracticeCount: number;
  absentCount: number;
  incompleteCount: number;
  result: 'pass' | 'fail' | 'withheld' | 'incomplete';
}

export function computeTermAndCumulativeMetrics(
  termCourses: ComputedCourseOutcome[],
  cumulativeHistory: CumulativeAttemptSummary[],
  policy: GradingPolicyConfig,
): TermAndCumulativeResult {
  const excludeAudit = policy.excludeAuditCredits ?? true;
  const attemptSelection: AttemptSelectionRule = policy.attemptSelection ?? 'best';

  const countedCourses = termCourses.filter((c) => !(excludeAudit && c.isAuditExcluded));
  const sgpa = computeGPAFromEntries(countedCourses, policy);

  // Reduce cumulative history (which includes termCourses) by courseId
  const byCourse = new Map<string, CumulativeAttemptSummary[]>();
  for (const entry of cumulativeHistory) {
    if (excludeAudit && (entry.isAuditExcluded || entry.courseType === 'audit' || entry.credits <= 0)) {
      continue;
    }
    const list = byCourse.get(entry.courseId) ?? [];
    list.push(entry);
    byCourse.set(entry.courseId, list);
  }
  const reducedCumulative: CumulativeAttemptSummary[] = [];
  for (const attempts of byCourse.values()) {
    const selected = selectCountedCourseAttempt(attempts, attemptSelection);
    if (selected) reducedCumulative.push(selected);
  }
  const cgpa = computeGPAFromEntries(reducedCumulative, policy);

  const totalCreditsRegistered = countedCourses.reduce((s, c) => s + c.credits, 0);
  const totalCreditsEarned = countedCourses
    .filter((c) => c.result === 'pass')
    .reduce((s, c) => s + c.credits, 0);

  const incompleteCount = countedCourses.filter((c) => c.result === 'incomplete').length;
  const withheldCount = countedCourses.filter((c) => c.result === 'withheld').length;
  const malpracticeCount = countedCourses.filter((c) => c.result === 'malpractice').length;
  const absentCount = countedCourses.filter((c) => c.result === 'absent').length;
  const backlogs = countedCourses.filter((c) => c.result !== 'pass').length;

  let result: 'pass' | 'fail' | 'withheld' | 'incomplete' = 'pass';
  if (incompleteCount > 0) result = 'incomplete';
  else if (withheldCount > 0) result = 'withheld';
  else if (backlogs > 0) result = 'fail';

  return {
    sgpa,
    cgpa,
    totalCreditsRegistered,
    totalCreditsEarned,
    backlogs,
    withheldCount,
    malpracticeCount,
    absentCount,
    incompleteCount,
    result,
  };
}
