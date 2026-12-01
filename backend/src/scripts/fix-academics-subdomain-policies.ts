/**
 * 012 Phase 0 — roll the Academics sub-domain RBAC change into an existing database.
 *
 * Why a script: `DEFAULT_POLICIES` reaches a live database only through seeding,
 * and a college with a policy snapshot evaluates its OWN rows only
 * (engine.ts loadPolicies). Local JIT has 137 snapshot rows, so editing
 * defaults.ts alone changes nothing for it.
 *
 * What it changes (planner: academics-policy-migration.ts), for the system rows
 * and every snapshotted college:
 *   - faculty academics create/update: + internal-assessments, coursework
 *   - ST-EXAM academics:* (exams,results) → create/update/delete on exams,evaluation,results
 *   - + principal academics:approve (results); + approve DENY for hod, ST-ACOPS-AC, ST-ACOPS
 * A row that matches neither the old nor the new default is a customisation:
 * reported as a conflict, never touched.
 *
 *   npx ts-node -r dotenv/config src/scripts/fix-academics-subdomain-policies.ts            # dry run
 *   npx ts-node -r dotenv/config src/scripts/fix-academics-subdomain-policies.ts --apply    # writes, with backup
 *   npx ts-node -r dotenv/config src/scripts/fix-academics-subdomain-policies.ts --rollback <backup.json>
 * Options: --backup-dir <dir> (default: OS temp), --allow-remote (non-local MongoDB).
 */
/* eslint-disable no-console */
import mongoose from 'mongoose';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import redis from '../config/redis';
import { Policy } from '../models/platform/Policy';
import { College } from '../models/College';
import { invalidatePolicies, invalidateAllDefaults } from '../shared/rbac/cache';
import { planAcademicsPolicyMigration, validateDefaults, isChange, PlanOp, PolicyRow } from './academics-policy-migration';

export interface TargetPlan { target: string | null; ops: PlanOp[] }
interface Backup { createdAt: string; uri: string; before: Record<string, unknown>[]; inserted: string[] }

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function assertLocalUri(uri: string, allowRemote: boolean): void {
  const hosts = uri.replace(/^mongodb(\+srv)?:\/\//, '').split('/')[0]!.split('@').pop()!.split(',').map((h) => h.replace(/:\d+$/, ''));
  if (!allowRemote && (uri.startsWith('mongodb+srv://') || hosts.some((h) => !LOCAL_HOSTS.has(h)))) {
    throw new Error(`[fix-academics-policies] refusing non-local MongoDB (${hosts.join(',')}); pass --allow-remote if this is intended.`);
  }
}

async function snapshottedColleges(): Promise<string[]> {
  return ((await Policy.distinct('collegeId', { createdBy: 'snapshot', collegeId: { $ne: null } })) as mongoose.Types.ObjectId[]).map(String);
}

async function rowsOf(target: string | null): Promise<PolicyRow[]> {
  return (await Policy.find(target ? { collegeId: target } : { collegeId: null }).lean()) as unknown as PolicyRow[];
}

export async function planAll(): Promise<TargetPlan[]> {
  validateDefaults();
  const targets: Array<string | null> = [null, ...(await snapshottedColleges())];
  const plans: TargetPlan[] = [];
  for (const t of targets) plans.push({ target: t, ops: planAcademicsPolicyMigration(await rowsOf(t), t) });
  return plans;
}

async function invalidateAll(extra: string[] = []): Promise<number> {
  const colleges = new Set([...(await College.distinct('_id')).map(String), ...(await snapshottedColleges()), ...extra]);
  for (const c of colleges) await invalidatePolicies(c);
  await invalidateAllDefaults();
  return colleges.size;
}

export function describePlans(plans: TargetPlan[]): string {
  const lines: string[] = [];
  for (const p of plans) {
    lines.push(`  ${p.target ? `college ${p.target}` : 'system rows'}: ${p.ops.filter(isChange).length} change(s), ${p.ops.filter((o) => !isChange(o)).length} conflict(s)`);
    for (const o of p.ops) {
      if (o.type === 'update') lines.push(`    UPDATE ${o.key} → subDomain "${o.set.scope.subDomain}"`);
      if (o.type === 'insert') lines.push(`    INSERT ${o.key} (${o.doc.effect}${o.doc.scope?.subDomain ? `, ${o.doc.scope.subDomain}` : ''})`);
      if (o.type === 'delete') lines.push(`    DELETE ${o.key}`);
      if (o.type === 'conflict') lines.push(`    CONFLICT ${o.key}: ${o.reason} — left untouched`);
    }
  }
  return lines.join('\n');
}

export async function applyMigration(opts: { backupDir?: string; uri?: string } = {}): Promise<{ plans: TargetPlan[]; backupFile: string | null; changes: number }> {
  const plans = await planAll();
  const changes = plans.reduce((n, p) => n + p.ops.filter(isChange).length, 0);
  if (changes === 0) return { plans, backupFile: null, changes: 0 };

  const touched = plans.flatMap((p) => p.ops).filter((o): o is Extract<PlanOp, { id: unknown }> => o.type === 'update' || o.type === 'delete').map((o) => o.id);
  const before = await Policy.find({ _id: { $in: touched } }).lean();
  const dir = opts.backupDir ?? join(tmpdir(), 'juvion-migration-backups');
  mkdirSync(dir, { recursive: true });
  const backupFile = join(dir, `academics-policies-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const backup: Backup = { createdAt: new Date().toISOString(), uri: (opts.uri ?? '').replace(/\/\/[^@]*@/, '//***@'), before: before as unknown as Record<string, unknown>[], inserted: [] };
  writeFileSync(backupFile, JSON.stringify(backup, null, 2)); // written before any change

  for (const p of plans) {
    for (const o of p.ops) {
      if (o.type === 'update') await Policy.updateOne({ _id: o.id }, { $set: { scope: o.set.scope, updatedBy: 'migration-012' } });
      if (o.type === 'delete') await Policy.deleteOne({ _id: o.id });
      if (o.type === 'insert') {
        const doc = await Policy.create(o.doc);
        backup.inserted.push(String(doc._id));
        writeFileSync(backupFile, JSON.stringify(backup, null, 2));
      }
    }
  }
  await invalidateAll();

  const after = await planAll();
  const left = after.reduce((n, p) => n + p.ops.filter(isChange).length, 0);
  if (left > 0) throw new Error(`[fix-academics-policies] post-check failed: ${left} change(s) still planned. Roll back with --rollback ${backupFile}`);
  return { plans, backupFile, changes };
}

export async function rollbackMigration(backupFile: string): Promise<{ removed: number; restored: number }> {
  const backup = JSON.parse(readFileSync(backupFile, 'utf-8')) as Backup;
  const removed = (await Policy.deleteMany({ _id: { $in: backup.inserted.map((id) => new mongoose.Types.ObjectId(id)) } })).deletedCount ?? 0;
  let restored = 0;
  for (const raw of backup.before) {
    const doc = { ...raw, _id: new mongoose.Types.ObjectId(String(raw._id)), ...(raw.collegeId ? { collegeId: new mongoose.Types.ObjectId(String(raw.collegeId)) } : {}) };
    await Policy.collection.replaceOne({ _id: doc._id }, doc as never, { upsert: true });
    restored += 1;
  }
  await invalidateAll();
  return { removed, restored };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (f: string) => args.includes(f);
  const value = (f: string) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
  const uri = process.env.MONGODB_URI ?? process.env.MONGO_URI;
  if (!uri) { console.error('[fix-academics-policies] MONGODB_URI is not set.'); process.exit(1); }
  assertLocalUri(uri, flag('--allow-remote'));
  await mongoose.connect(uri);
  try {
    const rb = value('--rollback');
    if (rb) {
      const r = await rollbackMigration(rb);
      console.log(`[fix-academics-policies] rolled back: ${r.removed} inserted row(s) removed, ${r.restored} row(s) restored; caches invalidated.`);
      return;
    }
    if (!flag('--apply')) {
      const plans = await planAll();
      console.log(`[fix-academics-policies] DRY RUN (no writes). Pass --apply to make these changes:\n${describePlans(plans)}`);
      return;
    }
    const r = await applyMigration({ backupDir: value('--backup-dir'), uri });
    if (r.changes === 0) console.log('[fix-academics-policies] nothing to do — already migrated.');
    else console.log(`[fix-academics-policies] applied ${r.changes} change(s):\n${describePlans(r.plans)}\nbackup: ${r.backupFile}\npost-check: clean; caches invalidated.`);
  } finally {
    await redis.quit().catch(() => undefined);
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
