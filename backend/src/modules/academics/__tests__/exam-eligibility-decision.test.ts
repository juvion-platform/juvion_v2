import { describe, expect, it } from 'vitest';
import { decideExamEligibility } from '../exam-eligibility-decision';

const policy = { attendanceThreshold: 75, condonationThreshold: 65, feeClearanceRequired: true, academicEligibilityRequired: true, allowApprovedExceptions: true };
const evidence = { attendancePercent: 80, enrollmentVerified: true, academicEligible: true, attemptsAllowed: true, feeClearance: 'cleared' as const, condonationApproved: false, condonationFeeCleared: false, approvedException: false };

describe('session examination eligibility evidence', () => {
  it('requires affirmative evidence for every required check', () => {
    expect(decideExamEligibility(policy, evidence).status).toBe('eligible');
    expect(decideExamEligibility(policy, { ...evidence, attendancePercent: null }).status).toBe('pending_verification');
    expect(decideExamEligibility(policy, { ...evidence, feeClearance: 'unknown' }).status).toBe('pending_verification');
    expect(decideExamEligibility(policy, { ...evidence, academicEligible: null }).status).toBe('pending_verification');
  });
  it('does not confuse zero attendance with missing evidence', () => {
    expect(decideExamEligibility(policy, { ...evidence, attendancePercent: 0 }).status).toBe('ineligible');
  });
  it('takes thresholds from the pinned policy', () => {
    expect(decideExamEligibility({ ...policy, attendanceThreshold: 85 }, evidence).status).toBe('conditional');
    expect(decideExamEligibility({ ...policy, attendanceThreshold: 80 }, evidence).status).toBe('eligible');
  });
  it('requires approved and fee-cleared condonation within the policy floor', () => {
    const shortage = { ...evidence, attendancePercent: 70 };
    expect(decideExamEligibility(policy, shortage).status).toBe('conditional');
    expect(decideExamEligibility(policy, { ...shortage, condonationApproved: true }).status).toBe('pending_verification');
    expect(decideExamEligibility(policy, { ...shortage, condonationApproved: true, condonationFeeCleared: true }).status).toBe('eligible');
    expect(decideExamEligibility(policy, { ...shortage, attendancePercent: 64, condonationApproved: true, condonationFeeCleared: true }).status).toBe('ineligible');
  });
  it('does not let exceptions bypass identity, enrollment, attempts or payment evidence', () => {
    expect(decideExamEligibility(policy, { ...evidence, attendancePercent: 60, approvedException: true }).status).toBe('approved_exception');
    expect(decideExamEligibility(policy, { ...evidence, enrollmentVerified: false, approvedException: true }).status).toBe('ineligible');
    expect(decideExamEligibility(policy, { ...evidence, attemptsAllowed: false, approvedException: true }).status).toBe('ineligible');
    expect(decideExamEligibility(policy, { ...evidence, feeClearance: 'unknown', approvedException: true }).status).toBe('pending_verification');
    expect(decideExamEligibility(policy, { ...evidence, feeClearance: 'outstanding', approvedException: true }).status).toBe('ineligible');
  });
  it('refuses exceptions disabled by the policy', () => {
    expect(decideExamEligibility({ ...policy, allowApprovedExceptions: false }, { ...evidence, attendancePercent: 60, approvedException: true }).status).toBe('ineligible');
  });
  it('rejects invalid numerical attendance as unverified, with actionable reasons', () => {
    for (const value of [NaN, Infinity, -1, 101]) {
      const decision = decideExamEligibility(policy, { ...evidence, attendancePercent: value });
      expect(decision.status).toBe('pending_verification');
      expect(decision.reasons).toContain('Attendance evidence is missing or invalid');
    }
  });
  it('does not require policy-disabled academic or fee checks', () => {
    expect(decideExamEligibility({ ...policy, academicEligibilityRequired: false, feeClearanceRequired: false }, { ...evidence, academicEligible: null, feeClearance: 'unknown' }).status).toBe('eligible');
  });
});
