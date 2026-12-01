/**
 * 012 Phase 0 — pure planner for the Academics sub-domain policy migration.
 *
 * No database access: given the policy rows of one target (the system rows, or
 * one snapshotted college) it returns the operations that bring them to the 012
 * defaults. The runner (`fix-academics-subdomain-policies.ts`) loads, backs up,
 * applies and verifies.
 *
 * Only three shapes are touched, and only when they still look like the old
 * default. Anything else is a college customisation: reported, never changed.
 */
import { DEFAULT_POLICIES } from '../shared/rbac/defaults';

export interface PolicyRow {
  _id?: unknown;
  collegeId?: unknown;
  role: string;
  personaType?: string | null;
  module: string;
  action: string;
  effect: 'allow' | 'deny';
  priority: number;
  isActive: boolean;
  scope?: { subDomain?: string; [k: string]: unknown } | null;
  description?: string;
  createdBy?: string;
}

export type PlanOp =
  | { type: 'update'; key: string; id: unknown; set: { scope: Record<string, unknown> } }
  | { type: 'insert'; key: string; doc: PolicyRow }
  | { type: 'delete'; key: string; id: unknown }
  | { type: 'conflict'; key: string; reason: string };

export const OLD_FACULTY_SUBDOMAINS = 'attendance,marks,lesson-plans,feedback';
export const OLD_EXAM_SUBDOMAINS = 'exams,results';

const keyOf = (r: { role: string; personaType?: string | null; module: string; action: string }) =>
  `${r.role}|${r.personaType ?? '-'}|${r.module}|${r.action}`;

function defaultRow(role: string, personaType: string | null, action: string): PolicyRow {
  const row = DEFAULT_POLICIES.find((p) => p.role === role && (p.personaType ?? null) === personaType && p.module === 'academics' && p.action === action);
  if (!row) throw new Error(`[academics-policy-migration] DEFAULT_POLICIES has no ${role}|${personaType ?? '-'}|academics|${action} row — defaults.ts and the migration disagree.`);
  return row as PolicyRow;
}

/** Rows the migration inserts when their key is missing. */
const INSERT_KEYS: Array<[string, string | null, string]> = [
  ['principal', 'L-PRIN', 'approve'],
  ['principal', null, 'approve'],
  ['hod', null, 'approve'],
  ['staff', 'ST-ACOPS-AC', 'approve'],
  ['staff', 'ST-ACOPS', 'approve'],
];
const EXAM_ACTIONS = ['create', 'update', 'delete'] as const;

/** Throws when defaults.ts lacks a row this migration writes (pre-migration validation). */
export function validateDefaults(): void {
  defaultRow('faculty', null, 'create');
  defaultRow('faculty', null, 'update');
  for (const a of EXAM_ACTIONS) defaultRow('staff', 'ST-EXAM', a);
  for (const [r, p, a] of INSERT_KEYS) defaultRow(r, p, a);
  if (DEFAULT_POLICIES.some((p) => p.personaType === 'ST-EXAM' && p.module === 'academics' && p.action === '*')) {
    throw new Error('[academics-policy-migration] DEFAULT_POLICIES still has the ST-EXAM academics:* row.');
  }
}

function sameScopeExcept(a: PolicyRow['scope'], b: PolicyRow['scope'], ignore: string[]): boolean {
  const strip = (s: PolicyRow['scope']) => JSON.stringify(Object.fromEntries(Object.entries(s ?? {}).filter(([k, v]) => !ignore.includes(k) && v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0)).sort()));
  return strip(a) === strip(b);
}

/**
 * @param rows   every policy row of the target
 * @param target `null` for system rows, else the college id (inserted rows get it and `createdBy: 'snapshot'`)
 */
export function planAcademicsPolicyMigration(rows: PolicyRow[], target: string | null): PlanOp[] {
  validateDefaults();
  const ops: PlanOp[] = [];
  const byKey = new Map(rows.map((r) => [keyOf(r), r]));
  const withTarget = (row: PolicyRow, inherit?: Partial<PolicyRow>): PolicyRow => {
    const { collegeId: _c, ...rest } = row as PolicyRow & { collegeId?: unknown };
    return {
      ...rest,
      personaType: row.personaType ?? null,
      ...(inherit ?? {}),
      ...(target ? { collegeId: target } : {}),
      createdBy: target ? 'snapshot' : 'seed',
    };
  };

  // 1. Faculty create/update: widen the sub-domain list (P2 + coursework).
  for (const action of ['create', 'update']) {
    const key = `faculty|-|academics|${action}`;
    const row = byKey.get(key);
    if (!row) continue;
    const want = defaultRow('faculty', null, action).scope?.subDomain;
    const have = row.scope?.subDomain;
    if (have === want) continue;
    if (have === OLD_FACULTY_SUBDOMAINS && row.effect === 'allow' && sameScopeExcept(row.scope, { subDomain: have }, ['subDomain'])) {
      ops.push({ type: 'update', key, id: row._id, set: { scope: { ...(row.scope ?? {}), subDomain: want! } } });
    } else {
      ops.push({ type: 'conflict', key, reason: `customised: effect=${row.effect}, subDomain=${have ?? '(none)'}` });
    }
  }

  // 2. ST-EXAM academics:* → named create/update/delete without approve.
  const examKey = 'staff|ST-EXAM|academics|*';
  const wildcard = byKey.get(examKey);
  if (wildcard) {
    if (wildcard.effect === 'allow' && wildcard.scope?.subDomain === OLD_EXAM_SUBDOMAINS && sameScopeExcept(wildcard.scope, {}, ['subDomain'])) {
      for (const action of EXAM_ACTIONS) {
        const key = `staff|ST-EXAM|academics|${action}`;
        if (byKey.has(key)) { ops.push({ type: 'conflict', key, reason: 'already present beside the wildcard; left as is' }); continue; }
        ops.push({ type: 'insert', key, doc: withTarget(defaultRow('staff', 'ST-EXAM', action), { priority: wildcard.priority, isActive: wildcard.isActive }) });
      }
      ops.push({ type: 'delete', key: examKey, id: wildcard._id });
    } else {
      ops.push({ type: 'conflict', key: examKey, reason: `customised: effect=${wildcard.effect}, subDomain=${wildcard.scope?.subDomain ?? '(none)'}` });
    }
  }

  // 3. Approval rows: principal allow; HOD / academic coordinators deny.
  for (const [role, persona, action] of INSERT_KEYS) {
    const key = `${role}|${persona ?? '-'}|academics|${action}`;
    if (byKey.has(key)) continue;
    ops.push({ type: 'insert', key, doc: withTarget(defaultRow(role, persona, action)) });
  }
  return ops;
}

export const isChange = (op: PlanOp) => op.type !== 'conflict';
