import { describe, it, expect } from 'vitest';
import { decide } from '../engine';
import { DEFAULT_POLICIES } from '../defaults';
import type { PolicyDoc } from '../types';

/**
 * 012 — persona × action over the shipped defaults, through the engine's own
 * decide(). The route walk covers GETs only; this pins who may write and who
 * may approve in Academics, including what sub-personas inherit (parentCode).
 */
const policies = DEFAULT_POLICIES.map((p, i) => ({ ...p, _id: String(i) })) as PolicyDoc[];
const forRole = (role: string) => policies.filter((p) => p.role === role || p.role === '*');

/** Effective grant: 'deny', 'none', 'all' (module-wide) or the sub-domain list. */
function grant(role: string, chain: string[], action: string): string {
  const p = decide(forRole(role), [chain], 'academics', action);
  if (!p) return 'none';
  if (p.effect === 'deny') return 'deny';
  return p.scope?.subDomain ?? 'all';
}

describe('Academics persona × action matrix (012)', () => {
  it.each([
    // role, persona chain, action, expected
    ['faculty', ['F-FAC'], 'create', 'attendance,marks,internal-assessments,lesson-plans,feedback,coursework'],
    ['faculty', ['F-FAC'], 'delete', 'none'],
    ['faculty', ['F-FAC'], 'approve', 'none'],
    ['staff', ['ST-EXAM'], 'create', 'exams,evaluation,results'],
    ['staff', ['ST-EXAM'], 'delete', 'exams,evaluation,results'],
    ['staff', ['ST-EXAM'], 'approve', 'deny'],
    ['principal', ['L-PRIN'], 'approve', 'exams,results'],
    ['principal', ['L-PRIN'], 'create', 'none'],
    ['hod', ['F-HOD'], 'update', 'all'],
    ['hod', ['F-HOD'], 'approve', 'deny'],
    ['staff', ['ST-ACOPS'], 'create', 'all'],
    ['staff', ['ST-ACOPS'], 'approve', 'deny'],
    ['staff', ['ST-ACOPS-AC', 'ST-ACOPS'], 'approve', 'deny'],
    ['staff', ['ST-ACOPS-CC', 'ST-ACOPS'], 'create', 'course-offerings,lesson-plans,internal-assessments'],
    ['staff', ['ST-ACOPS-CC', 'ST-ACOPS'], 'delete', 'deny'],
    ['staff', ['ST-ACOPS-CC', 'ST-ACOPS'], 'approve', 'deny'],
    ['staff', ['ST-ACOPS-CR', 'ST-ACOPS'], 'create', 'deny'],
    ['staff', ['ST-ACOPS-CR', 'ST-ACOPS'], 'update', 'deny'],
    ['staff', ['ST-ACOPS-CR', 'ST-ACOPS'], 'delete', 'deny'],
    ['staff', ['ST-ACOPS-CR', 'ST-ACOPS'], 'read', 'all'],
    ['staff', ['ST-REG'], 'create', 'none'],
    ['student', ['L-STU'], 'create', 'none'],
    ['admin', ['L-ADM'], 'approve', 'all'],
  ])('%s %j %s → %s', (role, chain, action, expected) => {
    expect(grant(role as string, chain as string[], action as string)).toBe(expected);
  });
});
