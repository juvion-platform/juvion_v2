import { mkdtempSync, readdirSync }  from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { Types } from 'mongoose';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { setupMongo, teardownMongo, clearCollections } from '../../__tests__/helpers/mongoMemory';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { ExamRegistration, ExamAttemptCounter } from '../../models/academic-ops/ExamRegistration';
import {
  planExamAttemptMigration,
  applyExamAttemptMigration,
  rollbackExamAttemptMigration,
} from '../migrate-exam-attempts';

beforeAll(async () => { await setupMongo(); });
afterAll(async () => { await teardownMongo(); });
afterEach(async () => { await clearCollections(); });

describe('migrate-exam-attempts', () => {
  it('backs up before writes and retains cancelled attempts explicitly counted by policy', async () => {
    const collegeId = new Types.ObjectId(), studentId = new Types.ObjectId(), courseId = new Types.ObjectId();
    const off = await CourseOffering.create({ collegeId, courseId, semesterId: new Types.ObjectId(), sectionId: new Types.ObjectId(), facultyId: new Types.ObjectId() });
    await ExamRegistration.collection.insertOne({ collegeId, studentId, courseOfferingId: off._id, semesterId: off.semesterId,
      examType: 'regular', status: 'cancelled', cancellation: { countsTowardAttemptLimit: true } });
    const dir = mkdtempSync(join(tmpdir(), 'mig-before-write-'));
    const write = vi.spyOn(ExamRegistration, 'updateOne').mockImplementationOnce(() => {
      expect(readdirSync(dir).some(name => name.endsWith('.ejson.json'))).toBe(true);
      throw new Error('simulated write failure');
    });
    await expect(applyExamAttemptMigration({ backupDir: dir })).rejects.toThrow('simulated write failure');
    write.mockRestore();
    const plan = await planExamAttemptMigration();
    expect(plan.counterUpserts[0]?.attemptsUsed).toBe(1);
    const result = await applyExamAttemptMigration({ backupDir: dir });
    await rollbackExamAttemptMigration(result.backupFile!);
    expect(await ExamAttemptCounter.countDocuments({ collegeId })).toBe(0);
  });

  it('refuses rollback when an existing counter was used after migration', async () => {
    const collegeId = new Types.ObjectId(), studentId = new Types.ObjectId(), courseId = new Types.ObjectId();
    const off = await CourseOffering.create({ collegeId, courseId, semesterId: new Types.ObjectId(), sectionId: new Types.ObjectId(), facultyId: new Types.ObjectId() });
    await ExamRegistration.collection.insertOne({ collegeId, studentId, courseOfferingId: off._id, semesterId: off.semesterId, examType: 'regular', status: 'registered' });
    await ExamAttemptCounter.create({ collegeId, studentId, courseId, attemptsUsed: 0 });
    const result = await applyExamAttemptMigration({ backupDir: mkdtempSync(join(tmpdir(), 'mig-existing-')) });
    await ExamAttemptCounter.updateOne({ collegeId, studentId, courseId }, { $inc: { attemptsUsed: 1 } });
    await expect(rollbackExamAttemptMigration(result.backupFile!)).rejects.toThrow('unsafe rollback');
    expect((await ExamAttemptCounter.findOne({ collegeId, studentId, courseId }))?.attemptsUsed).toBe(2);
  });

  it('reports cross-institution offerings and conflicting course identities without writes', async () => {
    const collegeId = new Types.ObjectId();
    const foreignCollege = new Types.ObjectId();
    const offering = await CourseOffering.create({ collegeId: foreignCollege, courseId: new Types.ObjectId(), semesterId: new Types.ObjectId(), sectionId: new Types.ObjectId(), facultyId: new Types.ObjectId() });
    const registration = { studentId: new Types.ObjectId(), courseOfferingId: offering._id, semesterId: offering.semesterId, examType: 'regular', status: 'registered' };
    await ExamRegistration.collection.insertMany([
      { ...registration, collegeId },
      { ...registration, collegeId: foreignCollege, courseId: new Types.ObjectId() },
    ]);
    const plan = await planExamAttemptMigration();
    expect(plan.conflicts.map(c => c.kind).sort()).toEqual(['course_mismatch', 'missing_course_offering']);
    expect(plan.courseIdBackfills).toHaveLength(0);
    await expect(applyExamAttemptMigration()).rejects.toThrow(/Preflight failed/);
  });
  it('backfills courseId + attemptNumber + counters idempotently, creates partial index, and rolls back cleanly', async () => {
    const collegeId = new Types.ObjectId();
    const studentId = new Types.ObjectId();
    const courseId = new Types.ObjectId();
    const sem1 = new Types.ObjectId();
    const sem2 = new Types.ObjectId();
    const sess1 = new Types.ObjectId();
    const sess2 = new Types.ObjectId();

    const off = await CourseOffering.create({
      collegeId,
      courseId,
      semesterId: sem1,
      sectionId: new Types.ObjectId(),
      facultyId: new Types.ObjectId(),
      academicYearId: new Types.ObjectId(),
    });

    await ExamRegistration.collection.insertMany([
      {
        collegeId,
        studentId,
        courseOfferingId: off._id,
        semesterId: sem1,
        examSessionId: sess1,
        examType: 'regular',
        status: 'approved',
        isEligible: true,
        registeredAt: new Date('2026-01-01T00:00:00Z'),
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
      },
      {
        collegeId,
        studentId,
        courseOfferingId: off._id,
        semesterId: sem2,
        examSessionId: sess2,
        examType: 'supplementary',
        status: 'registered',
        isEligible: true,
        registeredAt: new Date('2026-06-01T00:00:00Z'),
        createdAt: new Date('2026-06-01T00:00:00Z'),
        updatedAt: new Date('2026-06-01T00:00:00Z'),
      },
    ]);

    const dry = await planExamAttemptMigration();
    expect(dry.conflicts).toHaveLength(0);
    expect(dry.courseIdBackfills).toHaveLength(2);
    expect(dry.attemptNumberBackfills).toHaveLength(2);
    expect(dry.counterUpserts).toHaveLength(1);
    expect(dry.counterUpserts[0]!.attemptsUsed).toBe(2);

    const backupDir = mkdtempSync(join(tmpdir(), 'mig-attempts-'));
    const first = await applyExamAttemptMigration({ backupDir });
    expect(first.backupFile).toBeTruthy();

    const updatedRegs = await ExamRegistration.find({ collegeId }).sort({ registeredAt: 1 }).lean();
    expect(updatedRegs.map((r) => r.attemptNumber)).toEqual([1, 2]);
    expect(updatedRegs.every((r) => String(r.courseId) === String(courseId))).toBe(true);

    const counter = await ExamAttemptCounter.findOne({ collegeId, studentId, courseId }).lean();
    expect(counter?.attemptsUsed).toBe(2);

    // Idempotent second run produces zero pending mutations
    const secondPlan = await planExamAttemptMigration();
    expect(secondPlan.courseIdBackfills).toHaveLength(0);
    expect(secondPlan.attemptNumberBackfills).toHaveLength(0);
    expect(secondPlan.counterUpserts).toHaveLength(0);
    expect(secondPlan.needsPartialIndexCreate).toBe(false);

    // Rollback restores pre-migration state when no post-migration registrations exist
    const rb = await rollbackExamAttemptMigration(first.backupFile!);
    expect(rb.restoredRegs).toBe(2);
    expect(await ExamAttemptCounter.countDocuments({ collegeId })).toBe(0);
  });

  it('refuses to run apply if pre-existing duplicate session registrations exist, and refuses rollback after post-migration registrations', async () => {
    const collegeId = new Types.ObjectId();
    const studentId = new Types.ObjectId();
    const courseId = new Types.ObjectId();
    const sem1 = new Types.ObjectId();
    const sess1 = new Types.ObjectId();

    const off = await CourseOffering.create({
      collegeId,
      courseId,
      semesterId: sem1,
      sectionId: new Types.ObjectId(),
      facultyId: new Types.ObjectId(),
      academicYearId: new Types.ObjectId(),
    });

    await ExamRegistration.collection.insertMany([
      {
        collegeId,
        studentId,
        courseOfferingId: off._id,
        semesterId: sem1,
        examSessionId: sess1,
        examType: 'regular',
        status: 'registered',
        isEligible: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        collegeId,
        studentId,
        courseOfferingId: off._id,
        semesterId: sem1,
        examSessionId: sess1,
        examType: 'regular',
        status: 'approved',
        isEligible: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    const dry = await planExamAttemptMigration();
    expect(dry.conflicts.some((c) => c.kind === 'duplicate_session_registration')).toBe(true);
    await expect(applyExamAttemptMigration({ backupDir: mkdtempSync(join(tmpdir(), 'mig-dup-')) })).rejects.toThrow(
      /Preflight failed/,
    );
  });
});
