/**
 * 012 Phase 2 — Attempt counter, courseId backfill & partial unique registration index migration.
 *
 * Strictly sets `autoIndex: false` / `autoCreate: false` before registering schemas so
 * pre-existing duplicate registrations never trigger background E11000 errors before preflight.
 *
 * Usage:
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-attempts.ts            # dry run
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-attempts.ts --apply    # writes, with EJSON backup
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-attempts.ts --rollback <backup.json>
 */
/* eslint-disable no-console */
import mongoose, { Types } from 'mongoose';
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const { EJSON } = mongoose.mongo.BSON;

import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { CourseOffering } from '../models/academic-ops/CourseOffering';
import { ExamRegistration, ExamAttemptCounter } from '../models/academic-ops/ExamRegistration';
import { assertLocalUri } from './migrate-exam-sessions';

export interface AttemptMigrationConflict {
  kind: 'duplicate_session_registration' | 'missing_course_offering' | 'course_mismatch' | 'partial_index_mismatch';
  collegeId: string;
  key: string;
  docIds: string[];
  reason: string;
}

export interface AttemptMigrationPlan {
  scannedRegistrations: number;
  courseIdBackfills: Array<{ regId: string; courseId: string }>;
  attemptNumberBackfills: Array<{ regId: string; attemptNumber: number }>;
  counterUpserts: Array<{ collegeId: string; studentId: string; courseId: string; attemptsUsed: number }>;
  needsPartialIndexCreate: boolean;
  indexesToReplace: Array<Record<string, any>>;
  conflicts: AttemptMigrationConflict[];
}

const TARGET_INDEX_NAME = 'uniq_college_student_course_session';

export async function planExamAttemptMigration(): Promise<AttemptMigrationPlan> {
  const regs = await ExamRegistration.find({})
    .select('_id collegeId studentId courseOfferingId courseId examSessionId attemptNumber cancellation status registeredAt createdAt')
    .sort({ registeredAt: 1, createdAt: 1, _id: 1 })
    .lean();

  const offeringIds = Array.from(new Set(regs.map((r) => String(r.courseOfferingId)).filter(Boolean)));
  const offerings = offeringIds.length
    ? await CourseOffering.find({ _id: { $in: offeringIds } }).select('_id collegeId courseId').lean()
    : [];
  const offeringToCourse = new Map<string, string>(offerings.map((o) => [`${String(o.collegeId)}|${String(o._id)}`, String(o.courseId)]));

  const conflicts: AttemptMigrationConflict[] = [];
  const courseIdBackfills: Array<{ regId: string; courseId: string }> = [];
  const attemptNumberBackfills: Array<{ regId: string; attemptNumber: number }> = [];

  // Map (collegeId, studentId, courseId, examSessionId) to check partial unique index safety
  const sessionCourseGroups = new Map<string, string[]>();
  // Map (collegeId, studentId, courseId) -> ordered non-cancelled registrations that count toward attempts
  const attemptSeqMap = new Map<string, Array<{ regId: string; existingAttempt?: number }>>();

  for (const r of regs) {
    const regId = String(r._id);
    const collegeId = String(r.collegeId);
    const studentId = String(r.studentId);
    const resolvedCourseId = offeringToCourse.get(`${collegeId}|${String(r.courseOfferingId)}`);

    if (!resolvedCourseId) {
      conflicts.push({
        kind: 'missing_course_offering',
        collegeId,
        key: `${collegeId}|${regId}`,
        docIds: [regId],
        reason: `ExamRegistration ${regId} references missing CourseOffering ${String(r.courseOfferingId)}`,
      });
      continue;
    }

    if (r.courseId && String(r.courseId) !== resolvedCourseId) {
      conflicts.push({ kind: 'course_mismatch', collegeId, key: `${collegeId}|${regId}`, docIds: [regId], reason: 'Stored course differs from the institution-owned offering; manual review required' });
      continue;
    }
    if (!r.courseId) {
      courseIdBackfills.push({ regId, courseId: resolvedCourseId });
    }

    if (r.examSessionId) {
      const uniqKey = `${collegeId}|${studentId}|${resolvedCourseId}|${String(r.examSessionId)}`;
      const bucket = sessionCourseGroups.get(uniqKey) ?? [];
      bucket.push(regId);
      sessionCourseGroups.set(uniqKey, bucket);
    }

    const counts = r.status === 'cancelled' ? r.cancellation?.countsTowardAttemptLimit === true : r.status !== 'rejected';
    if (counts) {
      const attemptKey = `${collegeId}|${studentId}|${resolvedCourseId}`;
      const list = attemptSeqMap.get(attemptKey) ?? [];
      list.push({ regId, existingAttempt: r.attemptNumber });
      attemptSeqMap.set(attemptKey, list);
    }
  }

  for (const [key, docIds] of sessionCourseGroups) {
    if (docIds.length > 1) {
      conflicts.push({
        kind: 'duplicate_session_registration',
        collegeId: key.split('|')[0]!,
        key,
        docIds,
        reason: `Multiple (${docIds.length}) registrations exist for (collegeId, studentId, courseId, examSessionId)=${key}`,
      });
    }
  }

  const counterUpserts: Array<{ collegeId: string; studentId: string; courseId: string; attemptsUsed: number }> = [];
  const existingCounters = await ExamAttemptCounter.find({}).select('collegeId studentId courseId attemptsUsed').lean();
  const existingCounterMap = new Map<string, number>(
    existingCounters.map((c) => [`${String(c.collegeId)}|${String(c.studentId)}|${String(c.courseId)}`, c.attemptsUsed]),
  );

  for (const [key, items] of attemptSeqMap) {
    const [collegeId, studentId, courseId] = key.split('|') as [string, string, string];
    items.forEach((item, idx) => {
      const desired = idx + 1;
      if (!item.existingAttempt || item.existingAttempt < desired) {
        attemptNumberBackfills.push({ regId: item.regId, attemptNumber: desired });
      }
    });
    const used = items.length;
    const prev = existingCounterMap.get(key) ?? 0;
    if (used > prev) {
      counterUpserts.push({ collegeId, studentId, courseId, attemptsUsed: used });
    }
  }

  // Check if partial unique index already exists
  const existingIndexes = await ExamRegistration.collection.listIndexes().toArray().catch(() => []);
  const targetKey = { collegeId: 1, studentId: 1, courseId: 1, examSessionId: 1 };
  const partial = { studentId: { $type: 'objectId' }, courseId: { $type: 'objectId' }, examSessionId: { $type: 'objectId' } };
  const canonical = (value: any): string => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
  const sameKey = (idx: any) => canonical(idx.key) === canonical(targetKey);
  const compatible = (idx: any) => idx.name === TARGET_INDEX_NAME && sameKey(idx) && idx.unique === true && canonical(idx.partialFilterExpression) === canonical(partial);
  const hasPartialIdx = existingIndexes.some(compatible);
  const indexesToReplace = existingIndexes.filter(idx => sameKey(idx) && !compatible(idx));
  const nameClash = existingIndexes.find(idx => idx.name === TARGET_INDEX_NAME && !sameKey(idx));
  if (nameClash) conflicts.push({ kind: 'partial_index_mismatch', collegeId: '*', key: TARGET_INDEX_NAME, docIds: [], reason: 'Target index name belongs to unrelated keys; manual review required' });

  return {
    scannedRegistrations: regs.length,
    courseIdBackfills,
    attemptNumberBackfills,
    counterUpserts,
    needsPartialIndexCreate: !hasPartialIdx,
    indexesToReplace,
    conflicts,
  };
}

interface BackupPayload {
  createdAt: string;
  uri: string;
  modifiedRegSnapshots: Array<Record<string, unknown>>;
  existingCounters: Array<Record<string, unknown>>;
  insertedCounterKeys: Array<{ collegeId: string; studentId: string; courseId: string }>;
  createdPartialIndex: boolean;
  replacedIndexes: Array<Record<string, any>>;
  expectedCounters: AttemptMigrationPlan['counterUpserts'];
}

export async function applyExamAttemptMigration(opts: {
  backupDir?: string;
  uri?: string;
} = {}): Promise<{ plan: AttemptMigrationPlan; backupFile: string | null }> {
  const plan = await planExamAttemptMigration();
  if (plan.conflicts.length > 0) {
    throw new Error(
      `[migrate-exam-attempts] Preflight failed with ${plan.conflicts.length} conflict(s): ${plan.conflicts[0]!.reason}`,
    );
  }

  const backupDir = opts.backupDir ?? tmpdir();
  mkdirSync(backupDir, { recursive: true });
  const backupFile = join(backupDir, `migrate-exam-attempts-${Date.now()}.ejson.json`);

  const impactedRegIds = Array.from(
    new Set([
      ...plan.courseIdBackfills.map((c) => c.regId),
      ...plan.attemptNumberBackfills.map((a) => a.regId),
    ]),
  );

  const modifiedRegSnapshots = impactedRegIds.length
    ? await ExamRegistration.find({ _id: { $in: impactedRegIds } }).lean()
    : [];
  const existingCounters = plan.counterUpserts.length ? await ExamAttemptCounter.find({ $or: plan.counterUpserts.map(c => ({ collegeId: c.collegeId, studentId: c.studentId, courseId: c.courseId })) }).lean() : [];
  const existingKeySet = new Set(
    existingCounters.map((c) => `${String(c.collegeId)}|${String(c.studentId)}|${String(c.courseId)}`),
  );

  const insertedCounterKeys = plan.counterUpserts.filter(c => !existingKeySet.has(`${c.collegeId}|${c.studentId}|${c.courseId}`))
    .map(({ collegeId, studentId, courseId }) => ({ collegeId, studentId, courseId }));
  const backup: BackupPayload = {
    createdAt: new Date().toISOString(), uri: opts.uri ?? 'local',
    modifiedRegSnapshots: modifiedRegSnapshots as unknown as Record<string, unknown>[],
    existingCounters: existingCounters as unknown as Record<string, unknown>[],
    insertedCounterKeys, createdPartialIndex: plan.needsPartialIndexCreate,
    replacedIndexes: plan.indexesToReplace, expectedCounters: plan.counterUpserts,
  };
  // Persist the complete recovery journal BEFORE the first database or index write.
  writeFileSync(backupFile, EJSON.stringify(backup, { relaxed: false }, 2), { encoding: 'utf8', flag: 'wx', flush: true });
  for (const idx of plan.indexesToReplace) await ExamRegistration.collection.dropIndex(idx.name);
  const regTenants = new Map(modifiedRegSnapshots.map(r => [String(r._id), r.collegeId]));

  for (const b of plan.courseIdBackfills) {
    await ExamRegistration.updateOne(
      { _id: new Types.ObjectId(b.regId), collegeId: regTenants.get(b.regId) },
      { $set: { courseId: new Types.ObjectId(b.courseId) } },
      { timestamps: false },
    );
  }

  for (const a of plan.attemptNumberBackfills) {
    await ExamRegistration.updateOne(
      { _id: new Types.ObjectId(a.regId), collegeId: regTenants.get(a.regId) },
      { $set: { attemptNumber: a.attemptNumber } },
      { timestamps: false },
    );
  }

  for (const c of plan.counterUpserts) {
    await ExamAttemptCounter.updateOne(
      {
        collegeId: new Types.ObjectId(c.collegeId),
        studentId: new Types.ObjectId(c.studentId),
        courseId: new Types.ObjectId(c.courseId),
      },
      {
        $max: { attemptsUsed: c.attemptsUsed },
        $setOnInsert: {
          collegeId: new Types.ObjectId(c.collegeId),
          studentId: new Types.ObjectId(c.studentId),
          courseId: new Types.ObjectId(c.courseId),
        },
      },
      { upsert: true },
    );
  }

  if (plan.needsPartialIndexCreate) {
    await ExamRegistration.collection.createIndex(
      { collegeId: 1, studentId: 1, courseId: 1, examSessionId: 1 },
      {
        name: TARGET_INDEX_NAME,
        unique: true,
        partialFilterExpression: {
          studentId: { $type: 'objectId' },
          courseId: { $type: 'objectId' },
          examSessionId: { $type: 'objectId' },
        },
      },
    );
  }

  return { plan, backupFile };
}

export async function rollbackExamAttemptMigration(backupFile: string): Promise<{ restoredRegs: number; restoredCounters: number }> {
  const raw = readFileSync(backupFile, 'utf8');
  const backup = EJSON.parse(raw) as BackupPayload;
  const migrationTime = new Date(backup.createdAt);

  // Validate every affected counter before rollback, including counters that predated migration.
  for (const expected of backup.expectedCounters ?? []) {
    const key = { collegeId: new Types.ObjectId(expected.collegeId), studentId: new Types.ObjectId(expected.studentId), courseId: new Types.ObjectId(expected.courseId) };
    const live = await ExamAttemptCounter.findOne(key).lean();
    const original = backup.existingCounters.find(c => String(c.collegeId) === expected.collegeId && String(c.studentId) === expected.studentId && String(c.courseId) === expected.courseId);
    if ((live && live.attemptsUsed !== expected.attemptsUsed && live.attemptsUsed !== original?.attemptsUsed) ||
        await ExamRegistration.exists({ ...key, $or: [{ createdAt: { $gt: migrationTime } }, { updatedAt: { $gt: migrationTime } }] })) {
      throw new Error('[migrate-exam-attempts] Refusing unsafe rollback: post-migration changes exist');
    }
  }
  if (backup.createdPartialIndex) {
    const indexes = await ExamRegistration.collection.listIndexes().toArray();
    if (indexes.some(i => i.name === TARGET_INDEX_NAME)) await ExamRegistration.collection.dropIndex(TARGET_INDEX_NAME);
  }
  let restoredRegs = 0;
  for (const snap of backup.modifiedRegSnapshots) {
    const unset: Record<string, 1> = {};
    const set: Record<string, unknown> = {};
    if (snap.courseId) set.courseId = snap.courseId;
    else unset.courseId = 1;
    if (typeof snap.attemptNumber === 'number') set.attemptNumber = snap.attemptNumber;
    else unset.attemptNumber = 1;

    await ExamRegistration.updateOne(
      { _id: snap._id, collegeId: snap.collegeId },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
    );
    restoredRegs++;
  }

  for (const ins of backup.insertedCounterKeys) {
    await ExamAttemptCounter.deleteOne({
      collegeId: new Types.ObjectId(ins.collegeId),
      studentId: new Types.ObjectId(ins.studentId),
      courseId: new Types.ObjectId(ins.courseId),
    });
  }

  let restoredCounters = 0;
  for (const c of backup.existingCounters) {
    await ExamAttemptCounter.updateOne(
      { _id: c._id, collegeId: c.collegeId },
      { $set: { attemptsUsed: c.attemptsUsed } },
    );
    restoredCounters++;
  }

  for (const idx of backup.replacedIndexes ?? []) {
    const { key, name, unique, sparse, partialFilterExpression, collation, expireAfterSeconds } = idx;
    await ExamRegistration.collection.createIndex(key, { name, ...(unique ? { unique } : {}), ...(sparse ? { sparse } : {}),
      ...(partialFilterExpression ? { partialFilterExpression } : {}), ...(collation ? { collation } : {}),
      ...(expireAfterSeconds !== undefined ? { expireAfterSeconds } : {}) });
  }

  return { restoredRegs, restoredCounters };
}

async function main() {
  const args = process.argv.slice(2);
  const allowRemote = args.includes('--allow-remote');
  const apply = args.includes('--apply');
  const rbIdx = args.indexOf('--rollback');
  const backupIdx = args.indexOf('--backup-dir');
  const backupDir = backupIdx >= 0 ? args[backupIdx + 1] : undefined;

  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/juvion_v2';
  assertLocalUri(uri, allowRemote);

  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    if (rbIdx >= 0) {
      const file = args[rbIdx + 1];
      if (!file) throw new Error('--rollback requires <backup.json>');
      const res = await rollbackExamAttemptMigration(file);
      console.log('[migrate-exam-attempts] Rollback complete:', JSON.stringify(res));
      return;
    }

    if (!apply) {
      const plan = await planExamAttemptMigration();
      console.log('[migrate-exam-attempts] DRY RUN:', JSON.stringify(plan, null, 2));
      return;
    }

    const res = await applyExamAttemptMigration({ backupDir, uri });
    console.log('[migrate-exam-attempts] APPLY COMPLETE:', JSON.stringify({
      scannedRegistrations: res.plan.scannedRegistrations,
      courseIdBackfills: res.plan.courseIdBackfills.length,
      attemptNumberBackfills: res.plan.attemptNumberBackfills.length,
      counterUpserts: res.plan.counterUpserts.length,
      createdPartialIndex: res.plan.needsPartialIndexCreate,
      backupFile: res.backupFile,
    }));
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
