import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { Types } from 'mongoose';
import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { setupMongo, teardownMongo, clearCollections } from '../../__tests__/helpers/mongoMemory';
import { College } from '../../models/College';
import { AcademicYear } from '../../models/academic-structure/AcademicYear';
import { Semester } from '../../models/academic-structure/Semester';
import { Regulation } from '../../models/academic-structure/Regulation';
import { Department } from '../../models/academic-structure/Department';
import { Programme } from '../../models/academic-structure/Programme';
import { Course } from '../../models/academic-ops/Course';
import { CourseOffering } from '../../models/academic-ops/CourseOffering';
import { Section } from '../../models/academic-structure/Section';
import { Batch } from '../../models/academic-structure/Batch';
import { Branch } from '../../models/academic-structure/Branch';
import { Person } from '../../models/people/Person';
import { Faculty } from '../../models/people/Faculty';
import { Student } from '../../models/people/Student';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { Backlog } from '../../models/academic-ops/Backlog';
import { RevaluationRequest } from '../../models/academic-ops/RevaluationRequest';
import { ExamPolicy, ExamPolicyVersion } from '../../models/academic-ops/ExamPolicy';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import {
  planExamSessionBackfill,
  applyExamSessionBackfill,
  rollbackExamSessionBackfill,
  assertLocalUri,
} from '../migrate-exam-sessions';
import { runExamDemoSeed } from '../seed-exam-demo';

async function createMinimalAcademicBase() {
  const college = await College.create({
    name: 'Test Inst',
    code: 'TESTINST',
    address: { line1: '1 Road', city: 'Hyd', state: 'TS', pincode: '500001' },
    contactEmail: 'admin@test.edu',
    contactPhone: '9000000001',
    subscription: { plan: 'premium', status: 'active' },
    status: 'active',
  });
  const collegeId = college._id;
  const reg = await Regulation.create({
    collegeId,
    code: 'R22',
    name: 'Regulation 2022',
    effectiveFromYear: 2022,
    totalCredits: 160,
    maxYears: 8,
  });
  const dept = await Department.create({ collegeId, code: 'CSE', name: 'Computer Science' });
  const prog = await Programme.create({
    collegeId,
    code: 'BTECH',
    name: 'Bachelor of Technology',
    level: 'UG',
    durationYears: 4,
    regulationId: reg._id,
  });
  const branch = await Branch.create({
    collegeId,
    code: 'CSE',
    name: 'CSE',
    programmeId: prog._id,
    departmentId: dept._id,
    intake: 60,
  });
  const batch = await Batch.create({
    collegeId,
    code: '2024',
    name: '2024-28',
    admissionYear: 2024,
    programmeId: prog._id,
    regulationId: reg._id,
  });
  const section = await Section.create({
    collegeId,
    name: 'A',
    branchId: branch._id,
    batchId: batch._id,
    year: 1,
    semester: 1,
    capacity: 60,
  });
  const ay1 = await AcademicYear.create({
    collegeId,
    code: 'AY2024-25',
    label: 'Academic Year 2024-25',
    startDate: new Date('2024-07-01'),
    endDate: new Date('2025-06-30'),
    isCurrent: false,
    status: 'completed',
  });
  const ay2 = await AcademicYear.create({
    collegeId,
    code: 'AY2026-27',
    label: 'Academic Year 2026-27',
    startDate: new Date('2026-07-01'),
    endDate: new Date('2027-06-30'),
    isCurrent: true,
    status: 'active',
  });
  const sem1 = await Semester.create({
    collegeId,
    academicYearId: ay1._id,
    number: 1,
    year: 2024,
    startDate: new Date('2024-07-01'),
    endDate: new Date('2024-12-20'),
    status: 'completed',
  });
  const sem2 = await Semester.create({
    collegeId,
    academicYearId: ay2._id,
    number: 1,
    year: 2026,
    startDate: new Date('2026-07-01'),
    endDate: new Date('2026-12-20'),
    status: 'active',
  });
  const course = await Course.create({
    collegeId,
    code: 'CS101',
    name: 'Data Structures',
    regulationId: reg._id,
    departmentId: dept._id,
    credits: 4,
    type: 'theory',
  });
  const facPerson = await Person.create({ collegeId, name: 'Dr. Faculty One', phone: '9111111111', email: 'fac@test.edu' });
  const faculty = await Faculty.create({
    collegeId,
    personId: facPerson._id,
    employeeCode: 'FAC-1',
    departmentId: dept._id,
    designation: 'Professor',
    qualification: 'PhD',
    joiningDate: new Date('2020-01-01'),
    contractType: 'regular',
    status: 'active',
  });
  const stuPerson = await Person.create({ collegeId, name: 'Student One', phone: '9222222222' });
  const student = await Student.create({
    collegeId,
    personId: stuPerson._id,
    admissionYear: 2024,
    rollNumber: '24CS001',
    programmeId: prog._id,
    branchId: branch._id,
    batchId: batch._id,
    sectionId: section._id,
    regulationId: reg._id,
    currentYear: 1,
    currentSemester: 1,
    admissionDate: new Date('2024-08-01'),
    status: 'active',
  });
  const offering = await CourseOffering.create({
    collegeId,
    courseId: course._id,
    sectionId: section._id,
    semesterId: sem1._id,
    facultyId: faculty._id,
  });

  return { collegeId, reg, dept, prog, ay1, ay2, sem1, sem2, course, facPerson, student, offering };
}

describe('Phase 1 migration & demo seed (012)', () => {
  beforeAll(setupMongo);
  afterEach(clearCollections);
  afterAll(teardownMongo);

  it('assertLocalUri allows localhost and refuses remote Mongo without --allow-remote', () => {
    expect(() => assertLocalUri('mongodb://localhost:27017/juvion_v2', false)).not.toThrow();
    expect(() => assertLocalUri('mongodb+srv://user:pass@cluster.mongodb.net/db', false)).toThrow(/refusing non-local/);
    expect(() => assertLocalUri('mongodb+srv://user:pass@cluster.mongodb.net/db', true)).not.toThrow();
  });

  it('migrate-exam-sessions: plans dry run, reports missing-semester conflict safely, applies idempotently, and rolls back', async () => {
    const base = await createMinimalAcademicBase();
    const { collegeId, sem1, course, student, offering } = base;

    const sched = await ExamSchedule.create({
      collegeId,
      semesterId: sem1._id,
      courseId: course._id,
      examType: 'regular',
      date: new Date('2024-12-01'),
      startTime: '09:30',
      endTime: '12:30',
      status: 'conducted',
    });
    const regRow = await ExamRegistration.create({
      collegeId,
      studentId: student._id,
      courseOfferingId: offering._id,
      semesterId: sem1._id,
      examType: 'regular',
      isEligible: true,
    });
    const ht = await HallTicket.create({
      collegeId,
      studentId: student._id,
      semesterId: sem1._id,
      hallTicketNumber: 'HT-001',
      examType: 'regular',
      eligibilityStatus: 'eligible',
      status: 'issued',
    });
    const mark = await ExternalMark.create({
      collegeId,
      studentId: student._id,
      courseId: course._id,
      semesterId: sem1._id,
      examType: 'regular',
      maxMarks: 100,
      marksObtained: 78,
      result: 'pass',
    });
    const gc = await GradeCard.create({
      collegeId,
      studentId: student._id,
      semesterId: sem1._id,
      courseId: course._id,
      internalMarks: 24,
      externalMarks: 55,
      totalMarks: 79,
      grade: 'A',
      gradePoints: 8,
      credits: 4,
      result: 'pass',
    });
    const sr = await SemesterResult.create({
      collegeId,
      studentId: student._id,
      semesterId: sem1._id,
      sgpa: 8,
      cgpa: 8,
      totalCreditsEarned: 4,
      totalCreditsRegistered: 4,
      backlogs: 0,
      result: 'pass',
      status: 'published',
    });
    const bl = await Backlog.create({
      collegeId,
      studentId: student._id,
      courseId: course._id,
      semesterId: sem1._id,
      originalExamType: 'regular',
      attempts: 1,
    });
    const rev = await RevaluationRequest.create({
      collegeId,
      studentId: student._id,
      courseId: course._id,
      semesterId: sem1._id,
      examType: 'regular',
      originalMarks: 78,
      reason: 'Recount check',
      feePaid: true,
      submittedAt: new Date(),
    });

    // Unmappable record pointing to a non-existent semester must be flagged as a conflict and left intact
    const orphanSemId = new Types.ObjectId();
    const orphan = await ExamSchedule.create({
      collegeId,
      semesterId: orphanSemId,
      courseId: course._id,
      examType: 'regular',
      date: new Date('2024-12-02'),
      startTime: '09:30',
      endTime: '12:30',
      status: 'scheduled',
    });

    const dry = await planExamSessionBackfill();
    expect(dry.sessionsToCreate).toBe(1);
    expect(dry.recordsToLink).toBe(8);
    expect(dry.conflicts).toHaveLength(1);
    expect(dry.conflicts[0]!.docId).toBe(String(orphan._id));
    expect(await ExamSession.countDocuments({})).toBe(0);

    const backupDir = mkdtempSync(join(tmpdir(), 'mig012-sess-'));
    const applied = await applyExamSessionBackfill({ backupDir });
    expect(applied.sessionsCreated).toBe(1);
    expect(applied.recordsLinked).toBe(8);
    expect(applied.conflicts).toHaveLength(1);
    expect(applied.backupPath).toBeTruthy();

    const sessions = await ExamSession.find({ collegeId }).lean();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.isLegacyBackfill).toBe(true);
    expect(sessions[0]!.status).toBe('completed');

    // Every mapped record points to the created legacy session; orphan untouched and still exists
    const sid = String(sessions[0]!._id);
    expect(String((await ExamSchedule.findById(sched._id))!.examSessionId)).toBe(sid);
    expect(String((await ExamRegistration.findById(regRow._id))!.examSessionId)).toBe(sid);
    expect(String((await HallTicket.findById(ht._id))!.examSessionId)).toBe(sid);
    expect(String((await ExternalMark.findById(mark._id))!.examSessionId)).toBe(sid);
    expect(String((await GradeCard.findById(gc._id))!.examSessionId)).toBe(sid);
    expect(String((await SemesterResult.findById(sr._id))!.examSessionId)).toBe(sid);
    expect(String((await Backlog.findById(bl._id))!.examSessionId)).toBe(sid);
    expect(String((await RevaluationRequest.findById(rev._id))!.examSessionId)).toBe(sid);
    const orphanAfter = await ExamSchedule.findById(orphan._id);
    expect(orphanAfter).not.toBeNull();
    expect(orphanAfter!.examSessionId).toBeUndefined();

    // Second run is idempotent
    const second = await applyExamSessionBackfill({ backupDir });
    expect(second.sessionsCreated).toBe(0);
    expect(second.recordsLinked).toBe(0);

    // Rollback restores exact pre-migration state
    const rb = await rollbackExamSessionBackfill(applied.backupPath!);
    expect(rb.restoredRecords).toBe(8);
    expect(rb.deletedSessions).toBe(1);
    expect(await ExamSession.countDocuments({})).toBe(0);
    expect((await SemesterResult.findById(sr._id))!.examSessionId).toBeUndefined();
  });

  it('seed-exam-demo: supports dry-run and is strictly idempotent across repeated invocations', async () => {
    const base = await createMinimalAcademicBase();
    const collegeId = String(base.collegeId);

    const dry = await runExamDemoSeed({ collegeId, dryRun: true });
    expect(dry.dryRun).toBe(true);
    expect(dry.created.examSessions).toBe(6);
    expect(dry.created.examPolicies).toBe(4);
    expect(await ExamSession.countDocuments({})).toBe(0);

    const first = await runExamDemoSeed({ collegeId });
    expect(first.dryRun).toBe(false);
    expect(first.created.examSessions).toBe(6);
    expect(first.created.examPolicies).toBe(4);
    expect(first.created.examPolicyVersions).toBe(5);
    expect(first.created.gradeTemplates).toBe(3);

    const second = await runExamDemoSeed({ collegeId });
    expect(second.created.examSessions).toBe(0);
    expect(second.created.examPolicies).toBe(0);
    expect(second.created.gradeTemplates).toBe(0);
    expect(second.skipped.examSessions).toBe(6);
    expect(second.skipped.examPolicies).toBe(4);
    expect(second.skipped.gradeTemplates).toBe(3);

    expect(await ExamPolicy.countDocuments({ collegeId })).toBe(4);
    expect(await ExamPolicyVersion.countDocuments({ collegeId })).toBe(5);
    expect(await GradeTemplate.countDocuments({ collegeId })).toBe(3);
  });
});
