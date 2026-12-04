import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import {
  planHallTicketMigration,
  applyHallTicketMigration,
  rollbackHallTicketMigration,
  TARGET_HT_INDEX_NAME,
} from '../migrate-hall-tickets';

let mongod: MongoMemoryServer;
let backupDir: string;

describe('migrate-hall-tickets script', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri(), { autoIndex: false, autoCreate: false });
    backupDir = mkdtempSync(join(tmpdir(), 'ht-mig-test-'));
  }, 60_000);

  afterAll(async () => {
    await mongoose.disconnect();
    await mongod.stop();
    rmSync(backupDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await HallTicket.collection.drop().catch(() => {});
  });

  it('replaces legacy (collegeId, studentId, semesterId) index with session-aware partial index while preserving legacy un-sessioned rows and safely rolls back', async () => {
    const collegeId = new Types.ObjectId();
    const stuId = new Types.ObjectId();
    const semId = new Types.ObjectId();

    await HallTicket.collection.createIndex(
      { collegeId: 1, studentId: 1, semesterId: 1 },
      { name: 'collegeId_1_studentId_1_semesterId_1', unique: true },
    );

    // Pre-existing legacy un-sessioned HallTicket
    await HallTicket.collection.insertOne({
      collegeId,
      studentId: stuId,
      semesterId: semId,
      hallTicketNumber: 'HT-LEGACY-001',
      examType: 'regular',
      courses: [],
      eligibilityStatus: 'eligible',
      status: 'issued',
    });

    const dry = await planHallTicketMigration();
    expect(dry.conflicts).toEqual([]);
    expect(dry.legacyPreservedTickets).toBe(1);
    expect(dry.needsSessionIndexCreate).toBe(true);
    expect(dry.legacySemesterIndexesToDrop).toHaveLength(1);

    const { backupFile } = await applyHallTicketMigration({ backupDir, uri: 'test' });
    const dryAfter = await planHallTicketMigration();
    expect(dryAfter.needsSessionIndexCreate).toBe(false);
    expect(dryAfter.legacySemesterIndexesToDrop).toHaveLength(0);

    const idxs = await HallTicket.collection.listIndexes().toArray();
    expect(idxs.some((i) => i.name === TARGET_HT_INDEX_NAME)).toBe(true);
    expect(idxs.some((i) => i.name === 'collegeId_1_studentId_1_semesterId_1')).toBe(false);

    // Same student in SAME semester CAN now receive separate Regular + Supplementary Hall Tickets for distinct sessions!
    const regSess = new Types.ObjectId();
    const suppSess = new Types.ObjectId();
    await HallTicket.collection.insertOne({
      collegeId,
      studentId: stuId,
      semesterId: semId,
      examSessionId: regSess,
      hallTicketNumber: 'HT-REG-001',
      examType: 'regular',
      courses: [],
      eligibilityStatus: 'eligible',
      status: 'issued',
    });
    await HallTicket.collection.insertOne({
      collegeId,
      studentId: stuId,
      semesterId: semId,
      examSessionId: suppSess,
      hallTicketNumber: 'HT-SUPP-001',
      examType: 'supplementary',
      courses: [],
      eligibilityStatus: 'eligible',
      status: 'issued',
    });

    // Rollback must refuse cleanly instead of deleting multi-session tickets!
    await expect(rollbackHallTicketMigration(backupFile)).rejects.toThrow(/Rollback blocked/);

    // Remove the post-migration session tickets, leaving only legacy doc -> rollback succeeds cleanly!
    await HallTicket.collection.deleteMany({ examSessionId: { $exists: true } });
    const rb = await rollbackHallTicketMigration(backupFile);
    expect(rb.restoredLegacyIndexes).toBe(1);
    const idxsAfterRb = await HallTicket.collection.listIndexes().toArray();
    expect(idxsAfterRb.some((i) => i.name === 'collegeId_1_studentId_1_semesterId_1')).toBe(true);
  });

  it('halts preflight on duplicate (collegeId, studentId, examSessionId) rows without dropping legacy index', async () => {
    const collegeId = new Types.ObjectId();
    const stuId = new Types.ObjectId();
    const semId = new Types.ObjectId();
    const sessId = new Types.ObjectId();
    await HallTicket.collection.createIndex(
      { collegeId: 1, studentId: 1, semesterId: 1 },
      { name: 'collegeId_1_studentId_1_semesterId_1', unique: true },
    );
    await HallTicket.collection.insertMany([
      { collegeId, studentId: stuId, semesterId: semId, examSessionId: sessId, hallTicketNumber: 'HT-1', examType: 'regular', courses: [], eligibilityStatus: 'eligible', status: 'draft' },
      { collegeId, studentId: stuId, semesterId: new Types.ObjectId(), examSessionId: sessId, hallTicketNumber: 'HT-2', examType: 'regular', courses: [], eligibilityStatus: 'eligible', status: 'draft' },
    ]);

    const dry = await planHallTicketMigration();
    expect(dry.conflicts).toHaveLength(1);
    expect(dry.conflicts[0]!.kind).toBe('duplicate_session_hallticket');
    await expect(applyHallTicketMigration({ backupDir })).rejects.toThrow(/Preflight failed/);
  });
});

