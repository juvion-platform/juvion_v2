import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Express } from 'express';
import { getTestApp, cleanupTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering } from '../factories/academic.factory';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Faculty } from '../../models/people/Faculty';
import { Student } from '../../models/people/Student';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { Evaluator } from '../../models/academic-ops/Evaluator';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { ExamPolicyVersion } from '../../models/academic-ops/ExamPolicy';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { invalidatePolicies } from '../../shared/rbac/cache';

describe('012 Phase 4 — Question Papers, Anonymous Scripts, Evaluator Bundles & Marks E2E', () => {
  let app: Express;
  let api: TestApi;
  let fx: BaseFixtures;

  const t: Record<string, string> = {};
  let sessionId = '';
  let policyId = '';
  let courseId = '';
  let student1Id = '';
  let student2Id = '';
  let student1Token = '';
  let externalEvalId = '';
  let instructorEvalId = '';
  let graderEvalId = '';

  const makeStaffToken = async (code: string, personaType: string, role = 'staff') => {
    const p = await Person.create({
      collegeId: fx.collegeId,
      name: code,
      phone: `9666${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`,
    });
    await Staff.create({
      collegeId: fx.collegeId,
      personId: p._id,
      employeeCode: `EMP-${code}`,
      designation: personaType,
      staffType: 'administrative',
      status: 'active',
    });
    const u = await createTestUser({
      collegeId: fx.collegeId,
      role,
      personaType,
      name: code,
      email: `${code.toLowerCase()}@exam4.test`,
      personId: String(p._id),
    });
    return { token: u.token, personId: String(p._id), userId: String(u.user._id) };
  };

  beforeAll(async () => {
    process.env.E2E_TESTING = '1';
    app = await getTestApp();
    process.env.RBAC_ENFORCE = 'true';
    api = createTestApi(app);
    fx = await seedBase();
    await invalidatePolicies(fx.collegeId);

    t.admin = fx.admin.token;
    t.principal = fx.principal.token;
    t.exam = (await makeStaffToken('EXAM4', 'ST-EXAM')).token;
    t.exam2 = (await makeStaffToken('EXAM4_CHECKER', 'ST-EXAM')).token;
    t.registrar = (await makeStaffToken('REG4', 'ST-REG')).token;

    const hodPerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD CSE P4', phone: '9777000011' });
    await Faculty.create({
      collegeId: fx.collegeId,
      personId: hodPerson._id,
      employeeCode: 'HOD-CSE-P4',
      designation: 'HOD',
      departmentId: fx.cse._id,
      contractType: 'regular',
      status: 'active',
    });
    t.hodCse = (await createTestUser({
      collegeId: fx.collegeId,
      role: 'hod',
      personaType: 'F-HOD',
      personas: ['F-HOD', 'F-FAC'],
      name: 'HOD CSE P4',
      email: 'hodcse@exam4.test',
      personId: String(hodPerson._id),
    })).token;

    const facInstructor = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    t.instructorFaculty = facInstructor.token;

    const facExt = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    t.assignedFaculty = facExt.token;

    const facGrader = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    t.graderFaculty = facGrader.token;

    const c = await createTestCourse(fx.collegeId, {
      code: 'CS401-P4',
      name: 'Compiler Design P4',
      regulationId: String(fx.regulation._id),
      departmentId: String(fx.cse._id),
    });
    courseId = String(c._id);
    const off = await createTestCourseOffering(fx.collegeId, {
      courseId,
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId: String(facInstructor.faculty._id),
    });

    const evalInstr = await Evaluator.create({
      collegeId: fx.collegeId,
      kind: 'internal',
      personId: facInstructor.faculty.personId,
      name: 'Course Instructor Evaluator',
      subjectsApproved: ['CS401-P4'],
      honorariumPerScript: 25,
      status: 'active',
    });
    instructorEvalId = String(evalInstr._id);

    const evalExt = await Evaluator.create({
      collegeId: fx.collegeId,
      kind: 'external',
      personId: facExt.faculty.personId,
      name: 'Assigned Paper Setter',
      subjectsApproved: ['CS401-P4'],
      honorariumPerScript: 40,
      status: 'active',
    });
    externalEvalId = String(evalExt._id);

    const evalGrader = await Evaluator.create({
      collegeId: fx.collegeId,
      kind: 'external',
      personId: facGrader.faculty.personId,
      name: 'Independent External Evaluator',
      subjectsApproved: ['CS401-P4'],
      honorariumPerScript: 40,
      status: 'active',
    });
    graderEvalId = String(evalGrader._id);

    const baseStu = { branchId: String(fx.cseBranch._id), programmeId: String(fx.btech._id), batchId: String(fx.batch._id) };
    const s1 = await createTestStudent(fx.collegeId, baseStu);
    const s2 = await createTestStudent(fx.collegeId, baseStu);
    student1Id = String(s1.student._id);
    student2Id = String(s2.student._id);
    student1Token = s1.token!;
    await Student.updateMany({ _id: { $in: [student1Id, student2Id] } }, { $set: { regulationId: fx.regulation._id } });

    const tpl = await GradeTemplate.create({
      collegeId: fx.collegeId,
      name: 'Phase 4 Scale',
      scheme: 'absolute',
      basis: 'percentage',
      bands: [
        { letter: 'O', minValue: 90, gradePoint: 10 },
        { letter: 'A', minValue: 75, gradePoint: 9 },
        { letter: 'B', minValue: 60, gradePoint: 8 },
        { letter: 'C', minValue: 40, gradePoint: 6 },
        { letter: 'F', minValue: 0, gradePoint: 0 },
      ],
      status: 'active',
    });

    const polRes = await api.as(t.admin!).post('/api/academics/exam-policies').send({
      code: 'EXPOL-P4',
      name: 'Phase 4 Exam Policy',
      regulationId: String(fx.regulation._id),
      programmeId: String(fx.btech._id),
      examType: 'regular',
      initialVersion: {
        gradeTemplateId: String(tpl._id),
        maxMarks: 100,
        internalWeightage: 30,
        externalWeightage: 70,
        practicalWeightage: 0,
        internalMinPercent: 35,
        externalMinPercent: 35,
        overallMinPercent: 40,
        graceMarksEnabled: true,
        maxGraceMarks: 5,
        moderationEnabled: true,
        maxModerationPercent: 10,
      },
    });
    expect(polRes.status).toBe(201);
    policyId = polRes.body._id;
    await api.as(t.admin!).post(`/api/academics/exam-policies/${policyId}/versions/${polRes.body.versions[0]._id}/publish`).send({});

    const now = new Date();
    const sessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EX-P4-01',
      name: 'Phase 4 Session',
      examType: 'regular',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: policyId,
      registrationOpenAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
      registrationCloseAt: new Date(now.getTime() + 5 * 86_400_000).toISOString(),
      examStartDate: new Date(now.getTime() + 10 * 86_400_000).toISOString(),
      examEndDate: new Date(now.getTime() + 20 * 86_400_000).toISOString(),
    });
    expect(sessRes.status).toBe(201);
    sessionId = sessRes.body._id;

    await ExamRegistration.insertMany([
      {
        collegeId: fx.collegeId,
        examSessionId: sessionId,
        semesterId: fx.sem1._id,
        courseOfferingId: off._id,
        studentId: student1Id,
        courseId,
        examType: 'regular',
        attemptNumber: 1,
        status: 'approved',
        eligibilityStatus: 'eligible',
        isEligible: true,
      },
      {
        collegeId: fx.collegeId,
        examSessionId: sessionId,
        semesterId: fx.sem1._id,
        courseOfferingId: off._id,
        studentId: student2Id,
        courseId,
        examType: 'regular',
        attemptNumber: 1,
        status: 'approved',
        eligibilityStatus: 'eligible',
        isEligible: true,
      },
    ]);
  });

  afterAll(async () => {
    process.env.RBAC_ENFORCE = 'false';
    await cleanupTestApp();
  });

  it('Question Papers Vault: strict isolation, encrypted file upload/stream, maker-checker & emergency swap', async () => {
    // Non-confidential roles blocked cleanly
    expect((await api.as(student1Token).get('/api/academics/exams/question-papers')).status).toBe(403);
    expect((await api.as(t.hodCse!).get('/api/academics/exams/question-papers')).status).toBe(403);
    expect((await api.as(t.registrar!).get('/api/academics/exams/question-papers')).status).toBe(403);
    expect((await api.as(t.instructorFaculty!).get('/api/academics/exams/question-papers')).status).toBe(403);

    // Assign Set A to externalEvalId (t.assignedFaculty)
    const createA = await api.as(t.exam!).post('/api/academics/exams/question-papers').send({
      examSessionId: sessionId,
      courseId,
      title: 'Compiler Design Set A',
      setCode: 'A',
      maxMarks: 70,
      durationMinutes: 180,
      setterEvaluatorId: externalEvalId,
    });
    expect(createA.status).toBe(201);
    const qpAId = createA.body._id;
    expect(createA.body.storageKey).toBeUndefined();

    // Assigned setter sees ONLY their paper via /my; unrelated faculty sees []
    const mySetter = await api.as(t.assignedFaculty!).get('/api/academics/exams/question-papers/my');
    expect(mySetter.status).toBe(200);
    expect(mySetter.body.items.some((q: any) => q._id === qpAId)).toBe(true);
    const myOther = await api.as(t.instructorFaculty!).get('/api/academics/exams/question-papers/my');
    expect(myOther.body.items).toHaveLength(0);

    // Reject fake PDF bytes
    const fakeUpload = await api
      .as(t.assignedFaculty!)
      .post(`/api/academics/exams/question-papers/${qpAId}/upload`)
      .attach('file', Buffer.from('FAKE-EXE'), { filename: 'fake.pdf', contentType: 'application/pdf' });
    expect(fakeUpload.status).toBe(400);

    // Real PDF upload & submit by assigned setter
    const pdfPayload = Buffer.from('%PDF-1.4\n1 0 obj << /Title (Set A) >> endobj\n%%EOF\n', 'utf8');
    const upA = await api
      .as(t.assignedFaculty!)
      .post(`/api/academics/exams/question-papers/${qpAId}/upload`)
      .attach('file', pdfPayload, { filename: 'set-a.pdf', contentType: 'application/pdf' });
    expect(upA.status).toBe(200);
    expect(upA.body.storageProvider).toBe('local_encrypted');

    const subA = await api.as(t.assignedFaculty!).post(`/api/academics/exams/question-papers/${qpAId}/submit`).send({ remarks: 'Ready' });
    expect(subA.status).toBe(200);

    // Maker-checker: setter CANNOT self-scrutinize
    expect(
      (await api.as(t.assignedFaculty!).post(`/api/academics/exams/question-papers/${qpAId}/scrutinize`).send({ decision: 'approve', remarks: 'Self check' })).status,
    ).toBe(403);

    // Confidential Exam Branch scrutinizes -> moderates -> ST-EXAM blocked from approve -> Principal approves & releases
    expect((await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpAId}/scrutinize`).send({ decision: 'approve', remarks: 'Blueprint OK' })).status).toBe(200);
    expect((await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpAId}/moderate`).send({ remarks: 'Balanced questions' })).status).toBe(200);
    expect((await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpAId}/approve`).send({ remarks: 'No authority' })).status).toBe(403);
    expect((await api.as(t.principal!).post(`/api/academics/exams/question-papers/${qpAId}/approve`).send({ remarks: 'Approved' })).status).toBe(200);
    expect((await api.as(t.principal!).post(`/api/academics/exams/question-papers/${qpAId}/release`).send({})).status).toBe(200);

    // Download streams decrypted PDF & logs access event; unrelated faculty blocked (403)
    expect((await api.as(t.instructorFaculty!).get(`/api/academics/exams/question-papers/${qpAId}/file`)).status).toBe(403);
    const dl = await api.as(t.principal!).get(`/api/academics/exams/question-papers/${qpAId}/file`);
    expect(dl.status).toBe(200);
    const audit = await api.as(t.exam!).get(`/api/academics/exams/question-papers/${qpAId}/audit-logs`);
    expect(audit.body.accessLogs.some((l: any) => l.action === 'download')).toBe(true);

    // Assign Reserve Set B -> emergency replace archives Set A
    const createB = await api.as(t.exam!).post('/api/academics/exams/question-papers').send({
      examSessionId: sessionId,
      courseId,
      title: 'Compiler Design Set B',
      setCode: 'B',
      setterName: 'Reserve Setter',
    });
    const qpBId = createB.body._id;
    await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpBId}/upload`).attach('file', pdfPayload, { filename: 'set-b.pdf', contentType: 'application/pdf' });
    await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpBId}/submit`).send({});
    await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpBId}/scrutinize`).send({ decision: 'approve', remarks: 'Reserve checked' });
    await api.as(t.exam!).post(`/api/academics/exams/question-papers/${qpBId}/moderate`).send({ remarks: 'Reserve moderated' });
    await api.as(t.principal!).post(`/api/academics/exams/question-papers/${qpBId}/approve`).send({});

    // Normal release fails 409 because Set A is released
    expect((await api.as(t.principal!).post(`/api/academics/exams/question-papers/${qpBId}/release`).send({})).status).toBe(409);
    const swap = await api.as(t.principal!).post(`/api/academics/exams/question-papers/${qpBId}/release`).send({
      emergencyReplace: true,
      emergencyReason: 'Transit seal anomaly reported on Set A',
    });
    expect(swap.status).toBe(200);
    expect(swap.body.status).toBe('released');
  }, 120_000);

  it('Evaluation Governance: anonymous scripts, conflict/cap enforcement, masked entry, CSV import, maker-checker verify, moderate, lock & authorized unlock', async () => {
    const genRes = await api.as(t.exam!).post('/api/academics/exams/evaluation/scripts/generate').send({
      examSessionId: sessionId,
      courseId,
    });
    expect(genRes.status).toBe(201);
    expect(genRes.body.createdCount).toBe(2);

    // Conflict: course instructor & QP setter both blocked cleanly unless overridden
    const conflictAlloc = await api.as(t.exam!).post('/api/academics/exams/evaluation/allocations').send({
      examSessionId: sessionId,
      courseId,
      evaluatorId: instructorEvalId,
    });
    expect(conflictAlloc.status).toBe(409);

    const setterConflictAlloc = await api.as(t.exam!).post('/api/academics/exams/evaluation/allocations').send({
      examSessionId: sessionId,
      courseId,
      evaluatorId: externalEvalId,
    });
    expect(setterConflictAlloc.status).toBe(409);

    // Allocate both anonymous scripts cleanly to independent graderEvalId
    const okAlloc = await api.as(t.exam!).post('/api/academics/exams/evaluation/allocations').send({
      examSessionId: sessionId,
      courseId,
      evaluatorId: graderEvalId,
      bundleCode: 'BND-CS401-01',
      workloadCap: 10,
    });
    expect(okAlloc.status).toBe(201);
    expect(okAlloc.body.assignedCount).toBe(2);

    // Independent grader reads /my-scripts: student identity STRICTLY stripped
    const myScripts = await api.as(t.graderFaculty!).get(`/api/academics/exams/evaluation/my-scripts?examSessionId=${sessionId}`);
    expect(myScripts.status).toBe(200);
    expect(myScripts.body.items).toHaveLength(2);
    for (const sc of myScripts.body.items) {
      expect(sc.studentId).toBeUndefined();
      expect(sc.rollNumber).toBeUndefined();
      expect(sc.studentName).toBeUndefined();
      expect(sc.maxMarks).toBe(70); // 70% of policy 100
    }

    const sc0 = myScripts.body.items[0];
    const sc1 = myScripts.body.items[1];

    // Unassigned evaluator cannot enter marks by scriptId or studentId
    expect(
      (await api.as(t.instructorFaculty!).post('/api/academics/exams/evaluation/marks/enter').send({
        examSessionId: sessionId,
        courseId,
        rows: [{ scriptId: sc0._id, markStatus: 'present', marksObtained: 50 }],
      })).status,
    ).toBe(403);

    // Evaluator enters 0 marks (present, fail) via direct entry + CSV import tests absent & bad marks preview
    const enter0 = await api.as(t.graderFaculty!).post('/api/academics/exams/evaluation/marks/enter').send({
      examSessionId: sessionId,
      courseId,
      rows: [{ dummyCode: sc0.dummyCode, markStatus: 'present', marksObtained: 0 }],
    });
    expect(enter0.status).toBe(200);
    expect(enter0.body.results[0].markStatus).toBe('present');
    expect(enter0.body.results[0].marksObtained).toBe(0);
    expect(enter0.body.results[0].result).toBe('fail'); // zero marks is failing present, NOT absent!

    // CSV bulk preview rejects out-of-range (75 > 70) then commits valid rows (including 50 + zero)
    const badCsv = `dummyCode,markStatus,marks\n${sc1.dummyCode},present,75\n`;
    const badPrev = await api
      .as(t.graderFaculty!)
      .post('/api/academics/exams/evaluation/marks/import/preview')
      .field('examSessionId', sessionId)
      .field('courseId', courseId)
      .attach('file', Buffer.from(badCsv, 'utf8'), { filename: 'bad.csv', contentType: 'text/csv' });
    expect(badPrev.status).toBe(200);
    expect(badPrev.body.errorCount).toBe(1);

    const goodCsv = `dummyCode,markStatus,marks,remarks\n${sc0.dummyCode},present,40,Evaluated script 1\n${sc1.dummyCode},absent,0,Candidate absent\n`;
    const commitCsv = await api
      .as(t.graderFaculty!)
      .post('/api/academics/exams/evaluation/marks/import/commit')
      .field('examSessionId', sessionId)
      .field('courseId', courseId)
      .attach('file', Buffer.from(goodCsv, 'utf8'), { filename: 'good.csv', contentType: 'text/csv' });
    expect(commitCsv.status).toBe(200);
    expect(commitCsv.body.enteredCount).toBe(2);

    // Cannot lock before verification
    expect((await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/lock').send({ examSessionId: sessionId, courseId })).status).toBe(409);

    // Separate Exam Controller verifies marks (maker-checker passes since enteredBy was evaluator)
    const verifyRes = await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/verify').send({ examSessionId: sessionId, courseId });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verifiedCount).toBe(2);

    // Maker-checker check: if t.exam enters a mark directly, t.exam CANNOT self-verify it
    await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/enter').send({
      examSessionId: sessionId,
      courseId,
      rows: [{ scriptId: sc0._id, markStatus: 'present', marksObtained: 44 }],
    });
    expect((await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/verify').send({ examSessionId: sessionId, courseId })).status).toBe(403);
    // Different checker (t.exam2) CAN verify cleanly
    expect((await api.as(t.exam2!).post('/api/academics/exams/evaluation/marks/verify').send({ examSessionId: sessionId, courseId })).status).toBe(200);

    // Moderate +3 grace marks preserves rawMarks=44 and yields marksObtained=47
    const modRes = await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/moderate').send({
      examSessionId: sessionId,
      courseId,
      graceDelta: 3,
      reason: 'Difficulty adjustment +3',
    });
    expect(modRes.status).toBe(200);
    expect(modRes.body.moderatedCount).toBe(1);
    expect(modRes.body.skippedCount).toBe(1); // absent skipped cleanly!

    const marksList = await api.as(t.exam!).get(`/api/academics/exams/evaluation/marks?examSessionId=${sessionId}&courseId=${courseId}`);
    const sc0Mark = marksList.body.items.find((m: any) => m.dummyCode === sc0.dummyCode);
    expect(sc0Mark.rawMarks).toBe(44);
    expect(sc0Mark.graceMarks).toBe(3);
    expect(sc0Mark.marksObtained).toBe(47);

    // Lock marks -> subsequent normal entry skips locked
    const lockRes = await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/lock').send({ examSessionId: sessionId, courseId });
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.lockedCount).toBe(2);

    const lockedOverwrite = await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/enter').send({
      examSessionId: sessionId,
      courseId,
      rows: [{ scriptId: sc0._id, markStatus: 'present', marksObtained: 60 }],
    });
    expect(lockedOverwrite.body.skippedLocked).toContain(sc0.dummyCode);

    // ST-EXAM cannot unlock/correct (403); Principal CAN correct with audit reason -> re-verified
    expect(
      (await api.as(t.exam!).post(`/api/academics/exams/evaluation/marks/${sc0Mark._id}/unlock-or-correct`).send({
        action: 'correct',
        reason: 'Recounting correction',
        marksObtained: 50,
        markStatus: 'present',
      })).status,
    ).toBe(403);

    const corrRes = await api.as(t.principal!).post(`/api/academics/exams/evaluation/marks/${sc0Mark._id}/unlock-or-correct`).send({
      action: 'correct',
      reason: 'Board approved totaling correction',
      marksObtained: 50,
      markStatus: 'present',
    });
    expect(corrRes.status).toBe(200);
    expect(corrRes.body.marksObtained).toBe(50);
    expect(corrRes.body.locked).toBe(false);
    expect(corrRes.body.correctionHistory.length).toBeGreaterThanOrEqual(2);

    // If SemesterResult is already published, unlock/correct refuses cleanly (409)
    await SemesterResult.create({
      collegeId: fx.collegeId,
      studentId: sc0Mark.studentId._id,
      semesterId: fx.sem1._id,
      sgpa: 8,
      cgpa: 8,
      totalCreditsRegistered: 4,
      totalCreditsEarned: 4,
      result: 'pass',
      status: 'published',
    });
    expect(
      (await api.as(t.principal!).post(`/api/academics/exams/evaluation/marks/${sc0Mark._id}/unlock-or-correct`).send({
        action: 'correct',
        reason: 'Blocked by published result',
        marksObtained: 55,
      })).status,
    ).toBe(409);

    // Dashboard stage question_papers is live
    const dash = await api.as(t.exam!).get(`/api/academics/exams/dashboard?examSessionId=${sessionId}`);
    expect(dash.status).toBe(200);
    expect(dash.body.readiness.find((r: any) => r.key === 'question_papers')?.available).toBe(true);
    expect(dash.body.summary.questionPapersReleasedCount).toBe(1);
    expect(dash.body.summary.anonymousScriptsCount).toBe(2);
  }, 120_000);

  it('Gate 2 Regressions: strict query Zod rejection, legacy external-marks lock/privacy, unverified & published-result moderation blocks', async () => {
    // 1. Strict query schema validation rejects bracket operator injection with 400
    expect(
      (await api.as(t.exam!).get('/api/academics/exams/question-papers?examSessionId[$ne]=bad')).status,
    ).toBe(400);
    expect(
      (await api.as(t.exam!).get('/api/academics/exams/evaluation/scripts?examSessionId[$ne]=bad')).status,
    ).toBe(400);
    expect(
      (await api.as(t.exam!).get('/api/academics/exams/evaluation/marks?examSessionId[$ne]=bad')).status,
    ).toBe(400);

    // 2. Legacy GET /api/academics/external-marks strips dummyCode/examScriptId for faculty caller
    const facLegacyMarks = await api
      .as(t.instructorFaculty!)
      .get(`/api/academics/external-marks?semesterId=${String(fx.sem1._id)}&courseId=${courseId}`);
    expect(facLegacyMarks.status).toBe(200);
    const itemsList = facLegacyMarks.body?.items ?? facLegacyMarks.body ?? [];
    expect(Array.isArray(itemsList)).toBe(true);
    for (const row of itemsList) {
      expect(row.dummyCode).toBeUndefined();
      expect(row.examScriptId).toBeUndefined();
    }

    // 3. Legacy PUT and bulk-enter must refuse/skip Phase 4 locked=true external marks
    const marksList = await api.as(t.exam!).get(`/api/academics/exams/evaluation/marks?examSessionId=${sessionId}&courseId=${courseId}`);
    const lockedMark = marksList.body.items.find((m: any) => m.locked === true);
    const unlockedMark = marksList.body.items.find((m: any) => m.locked === false);
    expect(lockedMark).toBeTruthy();
    expect(unlockedMark).toBeTruthy();

    expect(
      (await api.as(t.exam!).put(`/api/academics/external-marks/${lockedMark._id}`).send({ marksObtained: 55 })).status,
    ).toBe(409);

    const legacyBulk = await api.as(t.exam!).post('/api/academics/external-marks/bulk-enter').send({
      courseId,
      semesterId: String(fx.sem1._id),
      examType: 'regular',
      marks: [{ studentId: String(lockedMark.studentId._id), marksObtained: 55, maxMarks: 70 }],
    });
    expect(legacyBulk.status).toBe(201);
    expect(legacyBulk.body.skippedLocked).toContain(String(lockedMark.studentId._id));

    // 4. moderateMarksBatch rejects unverified marks (409), policy-disabled moderation (409), and published SemesterResult lock (409)
    expect(
      (await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/moderate').send({
        examSessionId: sessionId,
        courseId,
        markIds: [unlockedMark._id],
        graceDelta: 1,
        reason: 'Attempt moderate before verify',
      })).status,
    ).toBe(409);

    // Verify unlockedMark cleanly via checker (t.exam2), then test published SemesterResult & policy blocks
    expect(
      (await api.as(t.exam2!).post('/api/academics/exams/evaluation/marks/verify').send({
        examSessionId: sessionId,
        courseId,
        markIds: [unlockedMark._id],
      })).status,
    ).toBe(200);

    // Published SemesterResult exists for unlockedMark.studentId -> must block moderation with 409
    expect(
      (await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/moderate').send({
        examSessionId: sessionId,
        courseId,
        markIds: [unlockedMark._id],
        graceDelta: 1,
        reason: 'Attempt moderate after published result',
      })).status,
    ).toBe(409);

    // Policy disabling graceMarksEnabled & moderationEnabled blocks setModeratedMarks (409)
    const sessDoc = await ExamSession.findById(sessionId).select('examPolicyId examPolicyVersion').lean();
    const policyFilter = { collegeId: fx.collegeId, policyId: sessDoc!.examPolicyId, version: sessDoc!.examPolicyVersion };
    await ExamPolicyVersion.updateOne(
      policyFilter,
      { $set: { moderationEnabled: false, graceMarksEnabled: false } },
    );
    try {
      expect(
        (await api.as(t.exam!).post('/api/academics/exams/evaluation/marks/moderate').send({
          examSessionId: sessionId,
          courseId,
          markIds: [unlockedMark._id],
          setModeratedMarks: 52,
          reason: 'Attempt setModeratedMarks when policy disables moderation',
        })).status,
      ).toBe(409);
    } finally {
      await ExamPolicyVersion.updateOne(
        policyFilter,
        { $set: { moderationEnabled: true, graceMarksEnabled: true } },
      );
    }
  }, 60_000);
});
