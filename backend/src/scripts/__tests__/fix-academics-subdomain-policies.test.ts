import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const cache = vi.hoisted(() => ({
  invalidatePolicies: vi.fn(async (_collegeId: string) => undefined),
  invalidateAllDefaults: vi.fn(async () => undefined),
}));
vi.mock('../../shared/rbac/cache', () => cache);

import { Policy } from '../../models/platform/Policy';
import { College } from '../../models/College';
import { seedPolicies, snapshotPoliciesForCollege } from '../../shared/seed/policies';
import { setupMongo, teardownMongo, clearCollections } from '../../__tests__/helpers/mongoMemory';
import { applyMigration, planAll, rollbackMigration, assertLocalUri } from '../fix-academics-subdomain-policies';
import { planAcademicsPolicyMigration, OLD_FACULTY_SUBDOMAINS, OLD_EXAM_SUBDOMAINS } from '../academics-policy-migration';

/**
 * 012 Phase 0 — the RBAC rollout for snapshotted colleges. The world before it:
 * system rows and college snapshots carrying the pre-012 academics rows.
 */

async function makeCollege(code: string): Promise<string> {
  const c = await College.create({
    name: `College ${code}`, code,
    address: { line1: '1 Road', city: 'Hyderabad', state: 'Telangana', pincode: '500001' },
    contactEmail: `${code.toLowerCase()}@test.edu`, contactPhone: '9000000001',
    subscription: { plan: 'premium', status: 'active' }, status: 'active',
  });
  return String(c._id);
}

/** Rewrite one target's rows to the pre-012 shape. */
async function makeOld(collegeId: string | null): Promise<void> {
  const createdBy = collegeId ? 'snapshot' : 'seed';
  await Policy.updateMany({ collegeId, role: 'faculty', module: 'academics', action: { $in: ['create', 'update'] } }, { $set: { 'scope.subDomain': OLD_FACULTY_SUBDOMAINS } });
  await Policy.deleteMany({ collegeId, module: 'academics', $or: [{ personaType: 'ST-EXAM', action: { $ne: 'read' } }, { action: 'approve' }] });
  await Policy.create({ collegeId, role: 'staff', personaType: 'ST-EXAM', module: 'academics', action: '*', effect: 'allow', priority: 750, isActive: true, scope: { subDomain: OLD_EXAM_SUBDOMAINS }, description: 'Exam controller: exams and results', createdBy });
}

const academicsRows = async (collegeId: string | null) =>
  (await Policy.find({ collegeId, module: 'academics' }).lean())
    .map((p) => `${p.role}|${p.personaType ?? '-'}|${p.action}|${p.effect}|${p.scope?.subDomain ?? ''}|${p.isActive}`)
    .sort();

beforeAll(async () => { await setupMongo(); });
afterAll(async () => { await teardownMongo(); });
afterEach(async () => { await clearCollections(); vi.clearAllMocks(); });

describe('fix-academics-subdomain-policies', () => {
  it('migrates system rows and every snapshot, leaves customisations, is idempotent and rolls back exactly', async () => {
    await seedPolicies();
    const a = await makeCollege('AAA');
    const b = await makeCollege('BBB');
    const cascade = await makeCollege('CCC');
    await snapshotPoliciesForCollege(a);
    await snapshotPoliciesForCollege(b);
    await makeOld(null);
    await makeOld(a);
    await makeOld(b);
    // B customised its faculty create scope: the migration must not touch it.
    await Policy.updateOne({ collegeId: b, role: 'faculty', module: 'academics', action: 'create' }, { $set: { 'scope.subDomain': 'attendance' } });

    const before = { sys: await academicsRows(null), a: await academicsRows(a), b: await academicsRows(b) };

    const dry = await planAll();
    expect(dry.map((p) => p.target).sort()).toEqual([a, b, null].sort((x, y) => String(x).localeCompare(String(y))));
    expect(await academicsRows(a)).toEqual(before.a); // planning writes nothing

    const backupDir = mkdtempSync(join(tmpdir(), 'mig012-'));
    const first = await applyMigration({ backupDir });
    expect(first.changes).toBeGreaterThan(0);
    expect(first.backupFile).toBeTruthy();

    for (const target of [null, a]) {
      const rows = await academicsRows(target);
      expect(rows).toContain('faculty|-|create|allow|attendance,marks,internal-assessments,lesson-plans,feedback,coursework|true');
      expect(rows).toContain('staff|ST-EXAM|create|allow|exams,evaluation,results|true');
      expect(rows).toContain('staff|ST-EXAM|delete|allow|exams,evaluation,results|true');
      expect(rows.some((r) => r.startsWith('staff|ST-EXAM|*|'))).toBe(false);
      expect(rows).toContain('principal|L-PRIN|approve|allow|exams,results|true');
      expect(rows).toContain('hod|-|approve|deny||true');
      expect(rows).toContain('staff|ST-ACOPS-AC|approve|deny||true');
    }
    const bRows = await academicsRows(b);
    expect(bRows).toContain('faculty|-|create|allow|attendance|true'); // customisation kept
    expect(bRows).toContain('faculty|-|update|allow|attendance,marks,internal-assessments,lesson-plans,feedback,coursework|true');
    expect(await Policy.countDocuments({ collegeId: cascade })).toBe(0); // cascade college reads system rows

    const conflicts = (await planAll()).flatMap((p) => p.ops.filter((o) => o.type === 'conflict'));
    expect(conflicts).toHaveLength(1);
    expect(cache.invalidatePolicies).toHaveBeenCalledWith(cascade);
    expect(cache.invalidateAllDefaults).toHaveBeenCalled();

    const second = await applyMigration({ backupDir });
    expect(second.changes).toBe(0);

    await rollbackMigration(first.backupFile!);
    expect(await academicsRows(null)).toEqual(before.sys);
    expect(await academicsRows(a)).toEqual(before.a);
    expect(await academicsRows(b)).toEqual(before.b);
  });

  it('covers a non-snapshot college whose own academics row would outrank the system deny, without snapshotting it', async () => {
    await seedPolicies();
    const d = await makeCollege('DDD');
    await Policy.create({ collegeId: d, role: 'hod', module: 'academics', action: '*', effect: 'allow', priority: 800, isActive: true, scope: { departmentOnly: true }, createdBy: 'admin-ui' });
    await applyMigration({ backupDir: mkdtempSync(join(tmpdir(), 'mig012-')) });
    const deny = await Policy.findOne({ collegeId: d, role: 'hod', module: 'academics', action: 'approve' }).lean();
    expect(deny?.effect).toBe('deny');
    expect(deny?.createdBy).toBe('migration-012');
    expect(await Policy.countDocuments({ collegeId: d, createdBy: 'snapshot' })).toBe(0);
  });

  it('plans nothing for rows already at the 012 defaults', async () => {
    await seedPolicies();
    const rows = (await Policy.find({ collegeId: null }).lean()) as never[];
    expect(planAcademicsPolicyMigration(rows, null)).toEqual([]);
  });

  it('detects duplicate policy keys without collapsing them and refuses to apply partial updates', async () => {
    await seedPolicies();
    const e = await makeCollege('EEE');
    await snapshotPoliciesForCollege(e);
    await makeOld(e);
    // Insert a duplicate ST-EXAM wildcard row alongside the existing one.
    await Policy.create({
      collegeId: e, role: 'staff', personaType: 'ST-EXAM', module: 'academics', action: '*',
      effect: 'allow', priority: 750, isActive: true, scope: { subDomain: OLD_EXAM_SUBDOMAINS },
      description: 'Duplicate ST-EXAM wildcard', createdBy: 'snapshot',
    });

    const beforeE = await academicsRows(e);
    const beforeSys = await academicsRows(null);
    const dry = await planAll();
    const ePlan = dry.find((p) => p.target === e);
    expect(ePlan?.ops.some((o) => o.type === 'conflict' && o.duplicate && o.key === 'staff|ST-EXAM|academics|*')).toBe(true);
    // Must not plan a delete or insert for the duplicated key.
    expect(ePlan?.ops.some((o) => o.type === 'delete' && o.key === 'staff|ST-EXAM|academics|*')).toBe(false);

    await expect(applyMigration({ backupDir: mkdtempSync(join(tmpdir(), 'mig012-')) })).rejects.toThrow(/duplicate policy key/i);
    // Zero partial or destructive updates across any target.
    expect(await academicsRows(e)).toEqual(beforeE);
    expect(await academicsRows(null)).toEqual(beforeSys);
  });

  it('refuses a non-local MongoDB unless explicitly allowed', () => {
    expect(() => assertLocalUri('mongodb://localhost:27017/juvion_v2', false)).not.toThrow();
    expect(() => assertLocalUri('mongodb://127.0.0.1:27017/x', false)).not.toThrow();
    expect(() => assertLocalUri('mongodb://user:pw@db.example.com:27017/x', false)).toThrow(/non-local/);
    expect(() => assertLocalUri('mongodb+srv://cluster.example.net/x', false)).toThrow(/non-local/);
    expect(() => assertLocalUri('mongodb://db.example.com/x', true)).not.toThrow();
  });
});

void mongoose;
