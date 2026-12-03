/**
 * 012 Phase 1 — backward-compatible legacy ExamSession backfill migration.
 *
 * Scans legacy examination records (ExamSchedule, ExamRegistration, HallTicket,
 * ExternalMark, GradeCard, SemesterResult, Backlog, RevaluationRequest,
 * CondonationRequest) that lack `examSessionId`, groups unambiguously by
 * `(collegeId, semesterId, examType)`, creates deterministic legacy ExamSession
 * rows when absent, and sets `examSessionId`.
 *
 * Unmappable records (missing semesterId or missing referenced Semester) are
 * recorded as conflicts and left untouched — never deleted. Zero users or
 * passwords are modified.
 *
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-sessions.ts            # dry run
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-sessions.ts --apply    # writes, with EJSON backup
 *   npx --workspace=backend ts-node -r dotenv/config src/scripts/migrate-exam-sessions.ts --rollback <backup.json>
 */
/* eslint-disable no-console */
import mongoose, { Model, Types } from 'mongoose';
const { EJSON } = mongoose.mongo.BSON;
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AcademicYear } from '../models/academic-structure/AcademicYear';
import { Semester } from '../models/academic-structure/Semester';
import { ExamSession, ExamSessionStatus, ExamSessionType } from '../models/academic-ops/ExamSession';
import { ExamSchedule } from '../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../models/academic-ops/ExamRegistration';
import { HallTicket } from '../models/academic-ops/HallTicket';
import { ExternalMark } from '../models/academic-ops/ExternalMark';
import { GradeCard } from '../models/academic-ops/GradeCard';
import { SemesterResult } from '../models/academic-ops/SemesterResult';
import { Backlog } from '../models/academic-ops/Backlog';
import { RevaluationRequest } from '../models/academic-ops/RevaluationRequest';
import { CondonationRequest } from '../models/academic-ops/CondonationRequest';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function assertLocalUri(uri: string, allowRemote: boolean): void {
  const hosts = uri
    .replace(/^mongodb(\+srv)?:\/\//, '')
    .split('/')[0]!
    .split('@')
    .pop()!
    .split(',')
    .map((h) => h.replace(/:\d+$/, ''));
  if (!allowRemote && (uri.startsWith('mongodb+srv://') || hosts.some((h) => !LOCAL_HOSTS.has(h)))) {
    throw new Error(`[migrate-exam-sessions] refusing non-local MongoDB (${hosts.join(',')}); pass --allow-remote if intended.`);
  }
}

interface CollectionSpec {
  name: string;
  model: Model<any>;
  inferExamType: (doc: Record<string, any>) => string;
}

const TARGET_COLLECTIONS: CollectionSpec[] = [
  { name: 'ExamSchedule', model: ExamSchedule, inferExamType: (d) => d.examType || 'regular' },
  { name: 'ExamRegistration', model: ExamRegistration, inferExamType: (d) => d.examType || 'regular' },
  { name: 'HallTicket', model: HallTicket, inferExamType: (d) => d.examType || 'regular' },
  { name: 'ExternalMark', model: ExternalMark, inferExamType: (d) => d.examType || 'regular' },
  { name: 'GradeCard', model: GradeCard, inferExamType: () => 'regular' },
  { name: 'SemesterResult', model: SemesterResult, inferExamType: () => 'regular' },
  { name: 'Backlog', model: Backlog, inferExamType: (d) => d.originalExamType || 'regular' },
  { name: 'RevaluationRequest', model: RevaluationRequest, inferExamType: (d) => d.examType || 'regular' },
  { name: 'CondonationRequest', model: CondonationRequest, inferExamType: () => 'regular' },
];

const VALID_TYPES = new Set<ExamSessionType>(['regular', 'supplementary', 'improvement', 'mid', 'internal', 'practical']);

export interface BackfillConflict {
  collection: string;
  docId: string;
  collegeId: string;
  reason: string;
}

export interface PlannedSessionGroup {
  key: string;
  collegeId: string;
  semesterId: string;
  academicYearId: string;
  examType: ExamSessionType;
  existingSessionId: string | null;
  legacyCode: string;
  legacyName: string;
  legacyStatus: ExamSessionStatus;
  registrationOpenAt: Date;
  registrationCloseAt: Date;
  examStartDate: Date;
  examEndDate: Date;
  records: Array<{ collection: string; docId: string }>;
}

export interface BackfillPlan {
  groups: PlannedSessionGroup[];
  conflicts: BackfillConflict[];
  sessionsToCreate: number;
  recordsToLink: number;
}

interface BackfillBackup {
  createdAt: string;
  uri: string;
  insertedSessionIds: string[];
  linkedRecords: Array<{ collection: string; docId: string; previousExamSessionId: unknown }>;
}

function typeShortCode(examType: string): string {
  switch (examType) {
    case 'regular': return 'REG';
    case 'supplementary': return 'SUP';
    case 'improvement': return 'IMP';
    case 'mid': return 'MID';
    case 'internal': return 'INT';
    case 'practical': return 'PRAC';
    default: return 'OTH';
  }
}

export async function planExamSessionBackfill(): Promise<BackfillPlan> {
  const [semesters, years, existingSessions] = await Promise.all([
    Semester.find({}).lean(),
    AcademicYear.find({}).lean(),
    ExamSession.find({}).lean(),
  ]);

  const semMap = new Map<string, any>(semesters.map((s) => [`${s.collegeId}:${s._id}`, s]));
  const yearMap = new Map<string, any>(years.map((y) => [`${y.collegeId}:${y._id}`, y]));

  const groupMap = new Map<string, PlannedSessionGroup>();
  const conflicts: BackfillConflict[] = [];

  for (const spec of TARGET_COLLECTIONS) {
    const unlinked = await spec.model
      .find({ $or: [{ examSessionId: { $exists: false } }, { examSessionId: null }] })
      .lean();

    for (const doc of unlinked as Array<Record<string, any>>) {
      const collegeId = doc.collegeId ? String(doc.collegeId) : '';
      const semesterId = doc.semesterId ? String(doc.semesterId) : '';
      const rawType = spec.inferExamType(doc);

      if (!collegeId || !semesterId) {
        conflicts.push({
          collection: spec.name,
          docId: String(doc._id),
          collegeId: collegeId || 'unknown',
          reason: 'Missing collegeId or semesterId; cannot map unambiguously to an ExamSession',
        });
        continue;
      }

      if (!VALID_TYPES.has(rawType as ExamSessionType)) {
        conflicts.push({
          collection: spec.name,
          docId: String(doc._id),
          collegeId,
          reason: `Unsupported examType "${rawType}"`,
        });
        continue;
      }

      const sem = semMap.get(`${collegeId}:${semesterId}`);
      if (!sem) {
        conflicts.push({
          collection: spec.name,
          docId: String(doc._id),
          collegeId,
          reason: `Referenced Semester ${semesterId} not found in college ${collegeId}`,
        });
        continue;
      }

      const year = yearMap.get(`${collegeId}:${sem.academicYearId}`);
      if (!year) {
        conflicts.push({
          collection: spec.name,
          docId: String(doc._id),
          collegeId,
          reason: `AcademicYear ${sem.academicYearId} for Semester ${semesterId} not found in college ${collegeId}`,
        });
        continue;
      }

      const examType = rawType as ExamSessionType;
      const key = `${collegeId}:${semesterId}:${examType}`;
      let group = groupMap.get(key);
      if (!group) {
        const yearShort = String(year.code || year.label || sem.year)
          .replace(/[^a-zA-Z0-9-]/g, '')
          .toUpperCase();
        const legacyCode = `LEGACY-${yearShort}-S${sem.number}-${typeShortCode(examType)}`;
        const matchingSession = existingSessions.find(
          (s) =>
            String(s.collegeId) === collegeId &&
            (s.code === legacyCode ||
              (s.examType === examType &&
                Array.isArray(s.semesterIds) &&
                s.semesterIds.some((sid: any) => String(sid) === semesterId))),
        );

        const semStart = sem.startDate ? new Date(sem.startDate) : new Date();
        const semEnd = sem.endDate && new Date(sem.endDate) >= semStart ? new Date(sem.endDate) : new Date(semStart.getTime() + 90 * 86_400_000);
        const regOpen = semStart;
        const regClose = new Date(Math.min(semEnd.getTime(), semStart.getTime() + 30 * 86_400_000));
        const examStart = new Date(Math.max(regClose.getTime(), semEnd.getTime() - 14 * 86_400_000));
        const examEnd = semEnd;

        group = {
          key,
          collegeId,
          semesterId,
          academicYearId: String(year._id),
          examType,
          existingSessionId: matchingSession ? String(matchingSession._id) : null,
          legacyCode,
          legacyName: `Legacy ${examType} Examination — Sem ${sem.number} (${year.label})`,
          legacyStatus: sem.status === 'completed' ? 'completed' : 'active',
          registrationOpenAt: regOpen,
          registrationCloseAt: regClose,
          examStartDate: examStart,
          examEndDate: examEnd,
          records: [],
        };
        groupMap.set(key, group);
      }
      group.records.push({ collection: spec.name, docId: String(doc._id) });
    }
  }

  const groups = [...groupMap.values()].sort((a, b) => a.key.localeCompare(b.key));

  // Ensure deterministic collision-free legacyCode even when multiple Semester docs share a semester number
  const existingCodeSet = new Set(existingSessions.map((s) => `${s.collegeId}:${s.code}`));
  for (const g of groups) {
    if (g.existingSessionId) continue;
    let candidate = g.legacyCode;
    if (existingCodeSet.has(`${g.collegeId}:${candidate}`)) {
      candidate = `${g.legacyCode}-${g.semesterId.slice(-4).toUpperCase()}`;
    }
    g.legacyCode = candidate;
    existingCodeSet.add(`${g.collegeId}:${candidate}`);
  }

  const sessionsToCreate = groups.filter((g) => !g.existingSessionId).length;
  const recordsToLink = groups.reduce((acc, g) => acc + g.records.length, 0);

  return { groups, conflicts, sessionsToCreate, recordsToLink };
}

export async function applyExamSessionBackfill(opts: {
  backupDir?: string;
  mongoUri?: string;
}): Promise<{ backupPath: string | null; sessionsCreated: number; recordsLinked: number; conflicts: BackfillConflict[] }> {
  // Reconcile SemesterResult partial unique indexes so legacy (collegeId, studentId, semesterId)
  // never conflicts with multi-session (regular/supplementary/improvement) records.
  await SemesterResult.collection.dropIndex('collegeId_1_studentId_1_semesterId_1').catch(() => undefined);
  await SemesterResult.syncIndexes();

  const plan = await planExamSessionBackfill();
  if (plan.groups.length === 0) {
    return { backupPath: null, sessionsCreated: 0, recordsLinked: 0, conflicts: plan.conflicts };
  }

  const modelByName = new Map(TARGET_COLLECTIONS.map((c) => [c.name, c.model]));
  const backup: BackfillBackup = {
    createdAt: new Date().toISOString(),
    uri: (opts.mongoUri ?? '').replace(/\/\/[^@]+@/, '//***@'),
    insertedSessionIds: [],
    linkedRecords: [],
  };

  // Pre-allocate deterministic session ObjectIds so EJSON backup is written BEFORE any DB mutation
  const allocatedIds = new Map<string, Types.ObjectId>();
  for (const g of plan.groups) {
    if (!g.existingSessionId) {
      const preId = new Types.ObjectId();
      allocatedIds.set(g.key, preId);
      backup.insertedSessionIds.push(String(preId));
    }
    for (const r of g.records) {
      backup.linkedRecords.push({
        collection: r.collection,
        docId: r.docId,
        previousExamSessionId: null,
      });
    }
  }

  const backupDir = opts.backupDir ?? tmpdir();
  mkdirSync(backupDir, { recursive: true });
  const backupPath = join(backupDir, `exam-sessions-backfill-${backup.createdAt.replace(/[:.]/g, '-')}.json`);
  writeFileSync(backupPath, EJSON.stringify(backup, undefined, 2, { relaxed: false }));

  let sessionsCreated = 0;
  let recordsLinked = 0;

  for (const g of plan.groups) {
    let sessionId = g.existingSessionId;
    if (!sessionId) {
      const preId = allocatedIds.get(g.key)!;
      await ExamSession.create({
        _id: preId,
        collegeId: new Types.ObjectId(g.collegeId),
        code: g.legacyCode,
        name: g.legacyName,
        examType: g.examType,
        academicYearId: new Types.ObjectId(g.academicYearId),
        semesterIds: [new Types.ObjectId(g.semesterId)],
        programmeIds: [],
        departmentIds: [],
        registrationOpenAt: g.registrationOpenAt,
        registrationCloseAt: g.registrationCloseAt,
        examStartDate: g.examStartDate,
        examEndDate: g.examEndDate,
        status: g.legacyStatus,
        isLegacyBackfill: true,
        notes: 'Automatically created by Phase 1 legacy ExamSession backfill migration.',
      });
      sessionId = String(preId);
      sessionsCreated += 1;
    }

    const byCollection = new Map<string, string[]>();
    for (const r of g.records) {
      const arr = byCollection.get(r.collection) ?? [];
      arr.push(r.docId);
      byCollection.set(r.collection, arr);
    }

    for (const [colName, ids] of byCollection.entries()) {
      const m = modelByName.get(colName)!;
      const res = await m.updateMany(
        {
          _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
          collegeId: new Types.ObjectId(g.collegeId),
          $or: [{ examSessionId: { $exists: false } }, { examSessionId: null }],
        },
        { $set: { examSessionId: new Types.ObjectId(sessionId) } },
      );
      recordsLinked += res.modifiedCount;
    }
  }

  // Self-verification: re-plan must find 0 remaining linkable groups
  const after = await planExamSessionBackfill();
  if (after.recordsToLink > 0) {
    throw new Error(`[migrate-exam-sessions] verification failed: ${after.recordsToLink} linkable record(s) still unlinked`);
  }

  return { backupPath, sessionsCreated, recordsLinked, conflicts: plan.conflicts };
}

export async function rollbackExamSessionBackfill(backupPath: string): Promise<{ restoredRecords: number; deletedSessions: number }> {
  const backup = EJSON.parse(readFileSync(backupPath, 'utf8')) as BackfillBackup;
  const modelByName = new Map(TARGET_COLLECTIONS.map((c) => [c.name, c.model]));

  const idsByCollection = new Map<string, Types.ObjectId[]>();
  for (const item of backup.linkedRecords) {
    const arr = idsByCollection.get(item.collection) ?? [];
    arr.push(new Types.ObjectId(item.docId));
    idsByCollection.set(item.collection, arr);
  }

  let restoredRecords = 0;
  for (const [colName, ids] of idsByCollection.entries()) {
    const m = modelByName.get(colName);
    if (!m) continue;
    const res = await m.updateMany({ _id: { $in: ids } }, { $unset: { examSessionId: '' } });
    restoredRecords += res.modifiedCount;
  }

  let deletedSessions = 0;
  if (backup.insertedSessionIds.length > 0) {
    const delRes = await ExamSession.deleteMany({
      _id: { $in: backup.insertedSessionIds.map((id) => new Types.ObjectId(id)) },
      isLegacyBackfill: true,
    });
    deletedSessions = delRes.deletedCount;
  }

  return { restoredRecords, deletedSessions };
}

function parseCliArgs(argv: string[]) {
  const flag = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  return {
    apply: argv.includes('--apply'),
    allowRemote: argv.includes('--allow-remote'),
    rollbackFile: flag('--rollback'),
    backupDir: flag('--backup-dir') ?? tmpdir(),
  };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/juvion_v2';
  assertLocalUri(uri, args.allowRemote);

  await mongoose.connect(uri);
  try {
    if (args.rollbackFile) {
      const res = await rollbackExamSessionBackfill(args.rollbackFile);
      console.log(`[migrate-exam-sessions] Rolled back ${args.rollbackFile}: ${res.restoredRecords} record(s) unlinked, ${res.deletedSessions} legacy session(s) removed.`);
      return;
    }

    const plan = await planExamSessionBackfill();
    if (!args.apply) {
      console.log('[migrate-exam-sessions] DRY RUN (no writes). Pass --apply to execute backfill:');
      console.log(`  sessionsToCreate: ${plan.sessionsToCreate}, recordsToLink: ${plan.recordsToLink}, conflicts: ${plan.conflicts.length}`);
      for (const g of plan.groups) {
        console.log(`  - ${g.legacyCode} (${g.examType}, ${g.legacyStatus}) -> ${g.records.length} record(s) [${g.existingSessionId ? 'existing session' : 'NEW'}]`);
      }
      for (const c of plan.conflicts) {
        console.log(`  CONFLICT ${c.collection}:${c.docId} — ${c.reason}`);
      }
      return;
    }

    const res = await applyExamSessionBackfill({ backupDir: args.backupDir, mongoUri: uri });
    console.log(`[migrate-exam-sessions] Applied cleanly: ${res.sessionsCreated} session(s) created, ${res.recordsLinked} record(s) linked, ${res.conflicts.length} conflict(s).`);
    if (res.backupPath) console.log(`  backup: ${res.backupPath}`);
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
