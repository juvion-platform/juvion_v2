export interface ExamEligibilityPolicyRules {
  attendanceThreshold: number;
  condonationThreshold: number;
  feeClearanceRequired: boolean;
  academicEligibilityRequired: boolean;
  allowApprovedExceptions: boolean;
}

export type FeeClearanceEvidence = 'cleared' | 'outstanding' | 'unknown';

export interface ExamEligibilityEvidence {
  attendancePercent: number | null | undefined;
  enrollmentVerified: boolean | null | undefined;
  academicEligible: boolean | null | undefined;
  attemptsAllowed: boolean | null | undefined;
  feeClearance: FeeClearanceEvidence | null | undefined;
  condonationApproved: boolean;
  condonationFeeCleared: boolean;
  approvedException: boolean;
}

export type ExamEligibilityStatus =
  | 'eligible'
  | 'conditional'
  | 'approved_exception'
  | 'pending_verification'
  | 'ineligible';

export interface ExamEligibilityDecision {
  status: ExamEligibilityStatus;
  isEligible: boolean;
  hasCondonation: boolean;
  reasons: string[];
}

function isValidPercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

/**
 * Pure policy-pinned eligibility decision engine for Phase 2+.
 *
 * SECURITY CONTRACT: every boolean and numeric value in `evidence` must be
 * resolved server-side from persisted, institution- and session-scoped records.
 * Never compute decisions from client-supplied flags, and never mark missing
 * attendance, fee, or academic evidence as eligible.
 */
export function decideExamEligibility(
  policy: ExamEligibilityPolicyRules,
  evidence: ExamEligibilityEvidence,
): ExamEligibilityDecision {
  const hardIneligibleReasons: string[] = [];
  const pendingReasons: string[] = [];
  let attendanceStatus: 'ok' | 'condoned' | 'condonable' | 'below_floor' | 'missing' = 'ok';
  let hasCondonation = false;

  // 1. Mandatory identity/enrollment & attempt-limit checks (never bypassed by exceptions)
  if (evidence.enrollmentVerified === false) {
    hardIneligibleReasons.push('Active course enrollment is not verified');
  } else if (evidence.enrollmentVerified == null) {
    pendingReasons.push('Course enrollment verification is pending');
  }

  if (evidence.attemptsAllowed === false) {
    hardIneligibleReasons.push('Maximum permitted examination attempts exceeded');
  } else if (evidence.attemptsAllowed == null) {
    pendingReasons.push('Attempt limit verification is pending');
  }

  // 2. Policy-driven academic eligibility check
  if (policy.academicEligibilityRequired) {
    if (evidence.academicEligible === false) {
      hardIneligibleReasons.push('Academic eligibility requirements not met');
    } else if (evidence.academicEligible == null) {
      pendingReasons.push('Academic eligibility evidence is missing');
    }
  }

  // 3. Policy-driven fee clearance check (missing invoice/ledger data stays pending)
  if (policy.feeClearanceRequired) {
    if (evidence.feeClearance === 'outstanding') {
      hardIneligibleReasons.push('Examination or prerequisite fee dues are outstanding');
    } else if (evidence.feeClearance === 'unknown' || evidence.feeClearance == null) {
      pendingReasons.push('Fee clearance evidence is missing or unverified');
    }
  }

  // 4. Policy-pinned factual attendance evaluation (zero is distinct from null/invalid)
  if (!isValidPercent(evidence.attendancePercent)) {
    attendanceStatus = 'missing';
    pendingReasons.push('Attendance evidence is missing or invalid');
  } else if (evidence.attendancePercent >= policy.attendanceThreshold) {
    attendanceStatus = 'ok';
  } else if (evidence.attendancePercent >= policy.condonationThreshold) {
    if (evidence.condonationApproved) {
      if (evidence.condonationFeeCleared) {
        attendanceStatus = 'condoned';
        hasCondonation = true;
      } else {
        attendanceStatus = 'condoned';
        pendingReasons.push('Approved condonation awaits condonation fee clearance');
      }
    } else {
      attendanceStatus = 'condonable';
    }
  } else {
    attendanceStatus = 'below_floor';
  }

  // Hard blockers always win over pending or conditional states
  if (hardIneligibleReasons.length > 0) {
    return {
      status: 'ineligible',
      isEligible: false,
      hasCondonation,
      reasons: [...hardIneligibleReasons, ...pendingReasons],
    };
  }

  // Attendance below condonation floor: only an explicitly enabled exception can rescue
  if (attendanceStatus === 'below_floor') {
    if (!(policy.allowApprovedExceptions && evidence.approvedException)) {
      const reasons = [
        `Attendance (${Math.round(evidence.attendancePercent!)}%) is below condonation threshold (${policy.condonationThreshold}%)`,
        ...pendingReasons,
      ];
      return { status: 'ineligible', isEligible: false, hasCondonation: false, reasons };
    }
    if (pendingReasons.length > 0) {
      return { status: 'pending_verification', isEligible: false, hasCondonation: false, reasons: pendingReasons };
    }
    return {
      status: 'approved_exception',
      isEligible: true,
      hasCondonation: false,
      reasons: ['Cleared under authorized examination exception'],
    };
  }

  // Any missing required evidence remains pending_verification
  if (pendingReasons.length > 0) {
    return {
      status: 'pending_verification',
      isEligible: false,
      hasCondonation,
      reasons: pendingReasons,
    };
  }

  // Shortage within condonation band without approved condonation (unless authorized exception applies)
  if (attendanceStatus === 'condonable') {
    if (policy.allowApprovedExceptions && evidence.approvedException) {
      return {
        status: 'approved_exception',
        isEligible: true,
        hasCondonation: false,
        reasons: ['Cleared under authorized examination exception'],
      };
    }
    return {
      status: 'conditional',
      isEligible: false,
      hasCondonation: false,
      reasons: [
        `Attendance (${Math.round(evidence.attendancePercent!)}%) is below ${policy.attendanceThreshold}% and eligible for condonation (${policy.condonationThreshold}% floor)`,
      ],
    };
  }

  return {
    status: 'eligible',
    isEligible: true,
    hasCondonation,
    reasons: [],
  };
}

