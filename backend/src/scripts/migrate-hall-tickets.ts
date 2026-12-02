/**
 * 012 Phase 3 — Hall Ticket session-aware partial unique index migration.
 *
 * Strictly sets `autoIndex: false` / `autoCreate: false` before importing models or connecting.
 * Preserves legacy un-sessioned HallTicket documents (`examSessionId == null`) without guessing
 * sessions, creates `uniq_college_student_session_hallticket` + `idx_hallticket_verify_hash` BEFORE
 * dropping the legacy `{ collegeId, studentId, semesterId }` unique index, and writes an atomic
 * EJSON backup (`flag: 'wx'`) prior to any database/index write.
 *
 * Usage:
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-hall-tickets.ts            # dry run
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-hall-tickets.ts --apply    # writes + EJSON backup
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-hall-tickets.ts --rollback <backup.json>
 */
/* eslint-disable no-console */
import mongoose from 'mongoose';
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const { EJSON } = mongoose.mongo.BSON;

import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { HallTicket } from '../models/academic-ops/HallTicket';
import { assertLocalUri } from './migrate-exam-sessions';

export const TARGET_HT_INDEX_NAME = 'uniq_college_student_session_hallticket';
export const TARGET_VERIFY_INDEX_NAME = 'idx_hallticket_verify_hash';

export interface HallTicketMigrationConflict {
  kind: 'duplicate_session_hallticket' | 'index_name_clash';
  collegeId: string;
  key: string;
  docIds: string[];
  reason: string;
}

export interface HallTicketMigrationPlan {
  scannedTickets: number;
  sessionLinkedTickets: number;
  legacyPreservedTickets: number;
  needsSessionIndexCreate: boolean;
  needsVerifyHashIndexCreate: boolean;
  legacySemesterIndexesToDrop: Array<Record<string, any>>;
  existingPartialIndexesToReplace: Array<Record<string, any>>;
  conflicts: HallTicketMigrationConflict[];
}

const canonical = (value: any): string =>
  JSON.stringify(
    value,
    (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
        : v,
  );

export async function planHallTicketMigration(): Promise<HallTicketMigrationPlan> {
  const [scannedTickets, sessionLinkedTickets, duplicateGroups] = await Promise.all([
    HallTicket.countDocuments({}),
    HallTicket.countDocuments({ examSessionId: { $ne: null } }),
    HallTicket.aggregate<{ _id: { collegeId: any; studentId: any; examSessionId: any }; ids: string[] }>([
      { $match: { examSessionId: { $ne: null } } },
      {
        $group: {
          _id: { collegeId: '$collegeId', studentId: '$studentId', examSessionId: '$examSessionId' },
          ids: { $push: { $toString: '$_id' } },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $limit: 100 },
    ]),
  ]);
  const legacyPreservedTickets = scannedTickets - sessionLinkedTickets;
  const conflicts: HallTicketMigrationConflict[] = [];

  for (const grp of duplicateGroups) {
    const gk = `${String(grp._id.collegeId)}|${String(grp._id.studentId)}|${String(grp._id.examSessionId)}`;
    conflicts.push({
      kind: 'duplicate_session_hallticket',
      collegeId: String(grp._id.collegeId),
      key: gk,
      docIds: grp.ids,
      reason: `Multiple HallTickets exist for same (collegeId, studentId, examSessionId): ${grp.ids.join(', ')}`,
    });
  }

  const existingIndexes = await HallTicket.collection.listIndexes().toArray().catch(() => []);
  const targetKey = { collegeId: 1, studentId: 1, examSessionId: 1 };
  const targetPartial = {
    studentId: { $type: 'objectId' },
    examSessionId: { $type: 'objectId' },
  };
  const sameSessionKey = (idx: any) => canonical(idx.key) === canonical(targetKey);
  const compatibleSessionIdx = (idx: any) =>
    idx.name === TARGET_HT_INDEX_NAME &&
    sameSessionKey(idx) &&
    idx.unique === true &&
    canonical(idx.partialFilterExpression) === canonical(targetPartial);

  const hasSessionIdx = existingIndexes.some(compatibleSessionIdx);
  const nameClash = existingIndexes.find((idx) => idx.name === TARGET_HT_INDEX_NAME && !sameSessionKey(idx));
  if (nameClash) {
    conflicts.push({
      kind: 'index_name_clash',
      collegeId: '*',
      key: TARGET_HT_INDEX_NAME,
      docIds: [],
      reason: `Index name "${TARGET_HT_INDEX_NAME}" exists with unexpected keys; resolve manually`,
    });
  }

  const existingPartialIndexesToReplace = existingIndexes.filter((idx) => sameSessionKey(idx) && !compatibleSessionIdx(idx));
  const legacyKey = canonical({ collegeId: 1, studentId: 1, semesterId: 1 });
  const legacySemesterIndexesToDrop = existingIndexes.filter((idx) => idx.unique === true && canonical(idx.key) === legacyKey);
  const hasVerifyHashIdx = existingIndexes.some(
    (idx) => idx.name === TARGET_VERIFY_INDEX_NAME || canonical(idx.key) === canonical({ verificationTokenHash: 1 }),
  );

  return {
    scannedTickets,
    sessionLinkedTickets,
    legacyPreservedTickets,
    needsSessionIndexCreate: !hasSessionIdx,
    needsVerifyHashIndexCreate: !hasVerifyHashIdx,
    legacySemesterIndexesToDrop,
    existingPartialIndexesToReplace,
    conflicts,
  };
}

interface HtBackupPayload {
  createdAt: string;
  uri: string;
  createdSessionIndex: boolean;
  createdVerifyHashIndex: boolean;
  droppedLegacyIndexes: Array<Record<string, any>>;
  replacedPartialIndexes: Array<Record<string, any>>;
}

export async function applyHallTicketMigration(
  opts: { backupDir?: string; uri?: string } = {},
): Promise<{ plan: HallTicketMigrationPlan; backupFile: string }> {
  const plan = await planHallTicketMigration();
  if (plan.conflicts.length > 0) {
    throw new Error(`[migrate-hall-tickets] Preflight failed: ${plan.conflicts[0]!.reason}`);
  }

  const backupDir = opts.backupDir ?? tmpdir();
  mkdirSync(backupDir, { recursive: true });
  const backupFile = join(backupDir, `migrate-hall-tickets-${Date.now()}-${Math.floor(Math.random() * 1000)}.ejson.json`);

  const backup: HtBackupPayload = {
    createdAt: new Date().toISOString(),
    uri: opts.uri ?? 'local',
    createdSessionIndex: plan.needsSessionIndexCreate,
    createdVerifyHashIndex: plan.needsVerifyHashIndexCreate,
    droppedLegacyIndexes: plan.legacySemesterIndexesToDrop,
    replacedPartialIndexes: plan.existingPartialIndexesToReplace,
  };

  writeFileSync(backupFile, EJSON.stringify(backup, { relaxed: false }, 2), { encoding: 'utf8', flag: 'wx', flush: true });

  for (const idx of plan.existingPartialIndexesToReplace) {
    await HallTicket.collection.dropIndex(idx.name);
  }

  if (plan.needsSessionIndexCreate) {
    await HallTicket.collection.createIndex(
      { collegeId: 1, studentId: 1, examSessionId: 1 },
      {
        name: TARGET_HT_INDEX_NAME,
        unique: true,
        partialFilterExpression: {
          studentId: { $type: 'objectId' },
          examSessionId: { $type: 'objectId' },
        },
      },
    );
  }

  if (plan.needsVerifyHashIndexCreate) {
    await HallTicket.collection.createIndex(
      { verificationTokenHash: 1 },
      { name: TARGET_VERIFY_INDEX_NAME, sparse: true },
    );
  }

  for (const idx of plan.legacySemesterIndexesToDrop) {
    await HallTicket.collection.dropIndex(idx.name);
  }

  return { plan, backupFile };
}

export async function rollbackHallTicketMigration(backupFile: string): Promise<{ restoredLegacyIndexes: number }> {
  const backup = EJSON.parse(readFileSync(backupFile, 'utf8')) as HtBackupPayload;

  // Preflight: refuse rollback if multi-session tickets now share (collegeId, studentId, semesterId)
  if (backup.droppedLegacyIndexes.length > 0) {
    const blocking = await HallTicket.aggregate<{ _id: { collegeId: any; studentId: any; semesterId: any } }>([
      { $group: { _id: { collegeId: '$collegeId', studentId: '$studentId', semesterId: '$semesterId' }, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 1 },
    ]);
    if (blocking.length > 0) {
      const k = `${String(blocking[0]!._id.collegeId)}|${String(blocking[0]!._id.studentId)}|${String(blocking[0]!._id.semesterId)}`;
      throw new Error(
        `[migrate-hall-tickets] Rollback blocked: multiple session HallTickets exist for legacy key ${k}. Preserving all records instead of deleting history.`,
      );
    }

    for (const idx of backup.droppedLegacyIndexes) {
      await HallTicket.collection.createIndex(idx.key, {
        name: idx.name,
        ...(idx.unique ? { unique: true } : {}),
        ...(idx.sparse ? { sparse: true } : {}),
        ...(idx.partialFilterExpression ? { partialFilterExpression: idx.partialFilterExpression } : {}),
      });
    }
  }

  if (backup.createdSessionIndex || (backup.replacedPartialIndexes?.length ?? 0) > 0) {
    const cur = await HallTicket.collection.listIndexes().toArray().catch(() => []);
    if (cur.some((i) => i.name === TARGET_HT_INDEX_NAME)) {
      await HallTicket.collection.dropIndex(TARGET_HT_INDEX_NAME);
    }
  }
  for (const idx of backup.replacedPartialIndexes ?? []) {
    await HallTicket.collection.createIndex(idx.key, {
      name: idx.name,
      ...(idx.unique ? { unique: true } : {}),
      ...(idx.sparse ? { sparse: true } : {}),
      ...(idx.partialFilterExpression ? { partialFilterExpression: idx.partialFilterExpression } : {}),
    });
  }
  if (backup.createdVerifyHashIndex) {
    const cur = await HallTicket.collection.listIndexes().toArray().catch(() => []);
    if (cur.some((i) => i.name === TARGET_VERIFY_INDEX_NAME)) {
      await HallTicket.collection.dropIndex(TARGET_VERIFY_INDEX_NAME);
    }
  }

  return { restoredLegacyIndexes: backup.droppedLegacyIndexes.length };
}

async function cliMain() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const rbIdx = args.indexOf('--rollback');
  const rollbackPath = rbIdx >= 0 ? args[rbIdx + 1] : undefined;

  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/juvion_v2';
  assertLocalUri(uri, args.includes('--allow-remote'));
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    if (rollbackPath) {
      const res = await rollbackHallTicketMigration(rollbackPath);
      console.log('[migrate-hall-tickets] ROLLBACK COMPLETE:', JSON.stringify(res));
    } else if (apply) {
      const res = await applyHallTicketMigration({ uri });
      console.log('[migrate-hall-tickets] APPLY COMPLETE:', JSON.stringify(res));
    } else {
      const plan = await planHallTicketMigration();
      console.log('[migrate-hall-tickets] DRY RUN:', JSON.stringify(plan, null, 2));
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  cliMain().catch((err) => {
    console.error('[migrate-hall-tickets] ERROR:', err);
    process.exit(1);
  });
}
