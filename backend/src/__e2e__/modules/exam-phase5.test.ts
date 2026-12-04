import { describe, it, expect, beforeAll } from 'vitest';
import type { Express } from 'express';
import { getTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering } from '../factories/academic.factory';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Faculty } from '../../models/people/Faculty';
import { Student } from '../../models/people/Student';
import { Regulation } from '../../models/academic-structure/Regulation';
import { GradeTemplate } from '../../models/academic-ops/GradeTemplate';
import { InternalAssessment } from '../../models/academic-ops/InternalAssessment';
import { InternalMark } from '../../models/academic-ops/InternalMark';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { Backlog } from '../../models/academic-ops/Backlog';
import { invalidatePolicies } from '../../shared/rbac/cache';

describe('012 Phase 5 — Policy-Driven Results, Approval Hierarchy & Versioning E2E', () => {
  let app: Express;
  let api: TestApi;
  let fx: BaseFixtures;

  const t: Record<string, string> = {};
  let sessionId = '';
  let policyId = '';
  let tplId = '';
  let course1Id = '';
  let course2Id = '';
  let off1Id = '';
  let stuCse1Id = '';
  let stuCse2Id = '';
  let stuEceId = '';
  let stuCse1Token = '';
  let stuCse2Token = '';
  let sr1IdSaved = '';

  const makeStaffToken = async (code: string, personaType: string, role = 'staff') => {
    const p = await Person.create({
      collegeId: fx.collegeId,
      name: code,
      phone: `9555${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`,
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
      email: `${code.toLowerCase()}@exam5.test`,
      personId: String(p._id),
    });
    return u.token;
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
    t.exam = await makeStaffToken('EXAM5', 'ST-EXAM');
    t.registrar = await makeStaffToken('REG5', 'ST-REG');

    const hodPerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD CSE P5', phone: '9777550011' });
    await Faculty.create({
      collegeId: fx.collegeId,
      personId: hodPerson._id,
      employeeCode: 'HOD-CSE-P5',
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
      name: 'HOD CSE P5',
      email: 'hodcse@exam5.test',
      personId: String(hodPerson._id),
    })).token;

    const fac = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    t.faculty = fac.token;

    await Regulation.updateOne(
      { _id: fx.regulation._id },
      {
        $set: {
          cieFormula: {
            totalCIEMarks: 30,
            components: [{ type: 'mid1', maxMarks: 30, weight: 1, aggregation: 'average' }],
          },
        },
      },
    );

    const c1 = await createTestCourse(fx.collegeId, {
      code: 'CS501-P5',
      name: 'Algorithms P5',
      credits: 4,
      regulationId: String(fx.regulation._id),
      departmentId: String(fx.cse._id),
    });
    const c2 = await createTestCourse(fx.collegeId, {
      code: 'CS502-P5',
      name: 'Networks P5',
      credits: 3,
      regulationId: String(fx.regulation._id),
      departmentId: String(fx.cse._id),
    });
    course1Id = String(c1._id);
    course2Id = String(c2._id);

    const off1 = await createTestCourseOffering(fx.collegeId, {
      courseId: course1Id,
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId: String(fac.faculty._id),
    });
    off1Id = String(off1._id);
    const off2 = await createTestCourseOffering(fx.collegeId, {
      courseId: course2Id,
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId: String(fac.faculty._id),
    });

    const baseCse = { branchId: String(fx.cseBranch._id), programmeId: String(fx.btech._id), batchId: String(fx.batch._id) };
    const s1 = await createTestStudent(fx.collegeId, baseCse);
    const s2 = await createTestStudent(fx.collegeId, baseCse);
    const sEce = await createTestStudent(fx.collegeId, {
      branchId: String(fx.eceBranch._id),
      programmeId: String(fx.btech._id),
      batchId: String(fx.batch._id),
    });
    stuCse1Id = String(s1.student._id);
    stuCse2Id = String(s2.student._id);
    stuEceId = String(sEce.student._id);
    stuCse1Token = s1.token!;
    stuCse2Token = s2.token!;
    await Student.updateMany(
      { _id: { $in: [stuCse1Id, stuCse2Id, stuEceId] } },
      { $set: { regulationId: fx.regulation._id } },
    );

    const tpl = await GradeTemplate.create({
      collegeId: fx.collegeId,
      name: 'Phase 5 CBCS',
      scheme: 'absolute',
      basis: 'percentage',
      bands: [
        { letter: 'O', minValue: 90, gradePoint: 10 },
        { letter: 'A+', minValue: 80, gradePoint: 9 },
        { letter: 'A', minValue: 70, gradePoint: 8 },
        { letter: 'B+', minValue: 60, gradePoint: 7 },
        { letter: 'B', minValue: 50, gradePoint: 6 },
        { letter: 'C', minValue: 40, gradePoint: 5 },
        { letter: 'F', minValue: 0, gradePoint: 0 },
      ],
      status: 'active',
    });

    const polRes = await api.as(t.admin!).post('/api/academics/exam-policies').send({
      code: 'EXPOL-P5',
      name: 'Phase 5 Hierarchy Policy',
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
        attemptSelection: 'best',
        failedCreditTreatment: 'include_zero_gp',
        excludeAuditCredits: true,
        approvalHierarchy: ['dept_verification', 'board_review', 'principal_approval', 'published'],
      },
    });
    expect(polRes.status).toBe(201);
    const pubPol = await api.as(t.admin!).post(
      `/api/academics/exam-policies/${polRes.body._id}/versions/${polRes.body.versions[0]._id}/publish`,
    );
    expect(pubPol.status).toBe(200);
    policyId = polRes.body._id;
    tplId = String(tpl._id);

    const sessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EXP5-01',
      name: 'Phase 5 Results Session',
      examType: 'regular',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: polRes.body._id,
      registrationOpenAt: new Date(Date.now() - 86400_000 * 10).toISOString(),
      registrationCloseAt: new Date(Date.now() + 86400_000 * 5).toISOString(),
      examStartDate: new Date(Date.now() + 86400_000 * 10).toISOString(),
      examEndDate: new Date(Date.now() + 86400_000 * 15).toISOString(),
    });
    expect(sessRes.status).toBe(201);
    sessionId = sessRes.body._id;

    // Seed CIE assessments + marks (30 max) for off1 & off2
    const ia1 = await InternalAssessment.create({
      collegeId: fx.collegeId,
      courseOfferingId: off1._id,
      name: 'Mid 1 CS501',
      type: 'mid1',
      maxMarks: 30,
      weightage: 100,
      date: new Date(),
      status: 'finalized',
    });
    const ia2 = await InternalAssessment.create({
      collegeId: fx.collegeId,
      courseOfferingId: off2._id,
      name: 'Mid 1 CS502',
      type: 'mid1',
      maxMarks: 30,
      weightage: 100,
      date: new Date(),
      status: 'finalized',
    });
    await InternalMark.create([
      { collegeId: fx.collegeId, assessmentId: ia1._id, studentId: stuCse1Id, marksObtained: 27, markStatus: 'present' },
      { collegeId: fx.collegeId, assessmentId: ia2._id, studentId: stuCse1Id, marksObtained: 24, markStatus: 'present' },
      { collegeId: fx.collegeId, assessmentId: ia1._id, studentId: stuCse2Id, marksObtained: 25, markStatus: 'present' },
      { collegeId: fx.collegeId, assessmentId: ia2._id, studentId: stuCse2Id, marksObtained: 20, markStatus: 'present' },
      { collegeId: fx.collegeId, assessmentId: ia1._id, studentId: stuEceId, marksObtained: 26, markStatus: 'present' },
    ]);

    await Enrollment.create([
      { collegeId: fx.collegeId, studentId: stuCse1Id, courseOfferingId: off1._id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: stuCse1Id, courseOfferingId: off2._id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: stuCse2Id, courseOfferingId: off1._id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: stuCse2Id, courseOfferingId: off2._id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: stuEceId, courseOfferingId: off1._id, semesterId: fx.sem1._id, status: 'enrolled' },
    ]);

    await ExamRegistration.create([
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse1Id, semesterId: fx.sem1._id, courseId: course1Id, courseOfferingId: off1._id, examType: 'regular', isEligible: true, feeClearanceStatus: 'cleared', status: 'approved' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse1Id, semesterId: fx.sem1._id, courseId: course2Id, courseOfferingId: off2._id, examType: 'regular', isEligible: true, feeClearanceStatus: 'cleared', status: 'approved' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse2Id, semesterId: fx.sem1._id, courseId: course1Id, courseOfferingId: off1._id, examType: 'regular', isEligible: true, feeClearanceStatus: 'cleared', status: 'approved' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse2Id, semesterId: fx.sem1._id, courseId: course2Id, courseOfferingId: off2._id, examType: 'regular', isEligible: true, feeClearanceStatus: 'cleared', status: 'approved' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuEceId, semesterId: fx.sem1._id, courseId: course1Id, courseOfferingId: off1._id, examType: 'regular', isEligible: true, feeClearanceStatus: 'cleared', status: 'approved' },
    ]);

    // External marks:
    // stuCse1: verified CS501=56 (27+56=83 A+ 9gp *4), CS502=50 (24+50=74 A 8gp *3) -> (36+24)/7 = 8.57
    // stuCse2: verified CS501=55 (25+55=80 A+ 9gp *4), CS502=20 (fail ext min 20/70=28.6% -> F 0gp *3) -> (36+0)/7 = 5.14, backlog CS502
    // stuEce: unverified draft (blocks compute!)
    await ExternalMark.create([
      { collegeId: fx.collegeId, examSessionId: sessionId, semesterId: fx.sem1._id, courseId: course1Id, studentId: stuCse1Id, examType: 'regular', maxMarks: 70, marksObtained: 56, markStatus: 'present', result: 'pass', verificationStatus: 'locked', locked: true, entrySource: 'evaluator' },
      { collegeId: fx.collegeId, examSessionId: sessionId, semesterId: fx.sem1._id, courseId: course2Id, studentId: stuCse1Id, examType: 'regular', maxMarks: 70, marksObtained: 50, markStatus: 'present', result: 'pass', verificationStatus: 'verified', locked: false, entrySource: 'evaluator' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse2Id, semesterId: fx.sem1._id, courseId: course1Id, examType: 'regular', maxMarks: 70, marksObtained: 55, markStatus: 'present', result: 'pass', verificationStatus: 'verified', locked: false, entrySource: 'evaluator' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuCse2Id, semesterId: fx.sem1._id, courseId: course2Id, examType: 'regular', maxMarks: 70, marksObtained: 20, markStatus: 'present', result: 'fail', verificationStatus: 'verified', locked: false, entrySource: 'evaluator' },
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuEceId, semesterId: fx.sem1._id, courseId: course1Id, examType: 'regular', maxMarks: 70, marksObtained: 0, markStatus: 'not_entered', result: 'fail', verificationStatus: 'draft', locked: false, entrySource: 'evaluator' },
    ]);
  }, 120_000);

  it('AC15.1–15.2: Preview/compute policy engine, configurable hierarchy, HOD dept scope, Approval != Publication & controlled v2 republication', async () => {
    // 1. Unauthorized personas blocked from compute/analytics/approval/publication
    expect((await api.as(t.faculty!).post('/api/academics/exams/results/compute').send({ examSessionId: sessionId })).status).toBe(403);
    expect((await api.as(t.registrar!).get(`/api/academics/exams/results/analytics?examSessionId=${sessionId}`)).status).toBe(403);
    expect((await api.as(stuCse1Token).post('/api/academics/exams/results/preview').send({ examSessionId: sessionId })).status).toBe(403);

    // Query injection rejected 400
    expect((await api.as(t.exam!).get('/api/academics/exams/results?examSessionId[$ne]=bad')).status).toBe(400);

    // 2. Preview shows CSE ready students and ECE blocked student
    const prevRes = await api.as(t.exam!).post('/api/academics/exams/results/preview').send({ examSessionId: sessionId });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.summary.readyStudents).toBe(2);
    expect(prevRes.body.summary.blockedStudents).toBe(1);
    const prev1 = prevRes.body.previews.find((p: any) => p.studentId === stuCse1Id);
    const prev2 = prevRes.body.previews.find((p: any) => p.studentId === stuCse2Id);
    expect(prev1.sgpa).toBe(8.57);
    expect(prev1.result).toBe('pass');
    expect(prev2.sgpa).toBe(5.14);
    expect(prev2.backlogs).toBe(1);
    expect(prev2.result).toBe('fail');

    // 3. Compute persists 2 ready students & skips incomplete stuEce
    const compRes = await api.as(t.exam!).post('/api/academics/exams/results/compute').send({ examSessionId: sessionId });
    expect(compRes.status).toBe(201);
    expect(compRes.body.processedCount).toBe(2);
    expect(compRes.body.skippedIncomplete).toContain(stuEceId);

    // 4. Hierarchy enforced: policy includes 'dept_verification' -> board-review before dept-verify fails 409!
    expect((await api.as(t.exam!).post('/api/academics/exams/results/board-review').send({ examSessionId: sessionId })).status).toBe(409);

    // HOD CSE dept-verify reaches CSE only (never ECE)
    const deptVerRes = await api.as(t.hodCse!).post('/api/academics/exams/results/dept-verify').send({ examSessionId: sessionId, remarks: 'Verified by CSE HOD' });
    expect(deptVerRes.status).toBe(200);
    expect(deptVerRes.body.verifiedCount).toBe(2);

    // ST-EXAM submits to board-review
    const brRes = await api.as(t.exam!).post('/api/academics/exams/results/board-review').send({ examSessionId: sessionId, boardDecision: 'Cleared by Exam Board' });
    expect(brRes.status).toBe(200);
    expect(brRes.body.reviewedCount).toBe(2);

    // ST-EXAM & HOD CANNOT approve or publish (403)
    expect((await api.as(t.exam!).post('/api/academics/exams/results/approve').send({ examSessionId: sessionId })).status).toBe(403);
    expect((await api.as(t.hodCse!).post('/api/academics/exams/results/publish').send({ examSessionId: sessionId })).status).toBe(403);

    // Principal approves -> status becomes 'approved', still invisible to student!
    const appRes = await api.as(t.principal!).post('/api/academics/exams/results/approve').send({ examSessionId: sessionId, reason: 'Approved by Principal' });
    expect(appRes.status).toBe(200);
    expect(appRes.body.approvedCount).toBe(2);

    const stuListWhileApproved = await api.as(stuCse1Token).get(`/api/academics/exams/results?examSessionId=${sessionId}`);
    expect(stuListWhileApproved.status).toBe(200);
    expect(stuListWhileApproved.body.items).toHaveLength(0); // Approval != Publication!

    // Explicit Publish -> now visible to student!
    const pubRes = await api.as(t.principal!).post('/api/academics/exams/results/publish').send({ examSessionId: sessionId });
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.publishedCount).toBe(2);

    const stuPublished = await api.as(stuCse1Token).get(`/api/academics/exams/results?examSessionId=${sessionId}`);
    expect(stuPublished.status).toBe(200);
    expect(stuPublished.body.items).toHaveLength(1);
    const sr1Id = stuPublished.body.items[0]._id;
    sr1IdSaved = sr1Id;
    expect(stuPublished.body.items[0].status).toBe('published');
    expect(stuPublished.body.items[0].currentVersion).toBe(1);

    // Student reads versions -> sees v1 published
    const v1List = await api.as(stuCse1Token).get(`/api/academics/exams/results/${sr1Id}/versions`);
    expect(v1List.status).toBe(200);
    expect(v1List.body.versions).toHaveLength(1);
    expect(v1List.body.versions[0].version).toBe(1);

    // 5. Controlled post-publication correction on stuCse2 (external CS502 raised from 20 -> 50 -> pass!)
    const allResults = await api.as(t.exam!).get(`/api/academics/exams/results?examSessionId=${sessionId}`);
    const sr2 = allResults.body.items.find((r: any) => String(r.studentId._id) === stuCse2Id);
    expect(sr2).toBeTruthy();

    // ST-EXAM cannot correct (403); Principal issues controlled correction v2
    expect(
      (await api.as(t.exam!).post(`/api/academics/exams/results/${sr2._id}/correct`).send({ reason: 'Unauthorized attempt' })).status,
    ).toBe(403);

    const corrRes = await api.as(t.principal!).post(`/api/academics/exams/results/${sr2._id}/correct`).send({
      reason: 'Board approved totaling recounting for CS502-P5',
      markAdjustments: [{ courseId: course2Id, externalMarks: 50, markStatus: 'present' }],
    });
    expect(corrRes.status).toBe(201);
    expect(corrRes.body.resultVersion.version).toBe(2);
    expect(corrRes.body.resultVersion.isCorrection).toBe(true);
    expect(corrRes.body.resultVersion.result).toBe('pass');
    expect(corrRes.body.semesterResult.status).toBe('computed');

    // While v2 correction is pending republication, stuCse2 still sees unchanged published v1!
    const stu2DuringCorrection = await api.as(stuCse2Token).get(`/api/academics/exams/results?examSessionId=${sessionId}`);
    expect(stu2DuringCorrection.status).toBe(200);
    expect(stu2DuringCorrection.body.items).toHaveLength(1);
    expect(stu2DuringCorrection.body.items[0].status).toBe('published');
    expect(stu2DuringCorrection.body.items[0].currentVersion).toBe(1);
    expect(stu2DuringCorrection.body.items[0].result).toBe('fail');
    expect(stu2DuringCorrection.body.items[0].sgpa).toBe(5.14);

    const stu2VersDuringCorrection = await api.as(stuCse2Token).get(`/api/academics/exams/results/${sr2._id}/versions`);
    expect(stu2VersDuringCorrection.status).toBe(200);
    expect(stu2VersDuringCorrection.body.versions).toHaveLength(1);
    expect(stu2VersDuringCorrection.body.versions[0].version).toBe(1);
    expect(stu2VersDuringCorrection.body.versions[0].status).toBe('published');

    const stu2GradeCardsDuringCorrection = await api.as(stuCse2Token).get(`/api/academics/grade-cards?semesterId=${fx.sem1._id}`);
    expect(stu2GradeCardsDuringCorrection.status).toBe(200);
    const gcCs502Pending = stu2GradeCardsDuringCorrection.body.items.find((g: any) => String(g.courseId?._id ?? g.courseId) === course2Id);
    expect(gcCs502Pending?.externalMarks).toBe(20);
    expect(gcCs502Pending?.result).toBe('fail');

    // Walk v2 cleanly back through dept-verify -> board-review -> approve -> publish
    expect((await api.as(t.hodCse!).post('/api/academics/exams/results/dept-verify').send({ examSessionId: sessionId, studentIds: [stuCse2Id] })).status).toBe(200);
    expect((await api.as(t.exam!).post('/api/academics/exams/results/board-review').send({ examSessionId: sessionId, studentIds: [stuCse2Id] })).status).toBe(200);
    expect((await api.as(t.principal!).post('/api/academics/exams/results/approve').send({ examSessionId: sessionId, studentIds: [stuCse2Id] })).status).toBe(200);
    expect((await api.as(t.principal!).post('/api/academics/exams/results/publish').send({ examSessionId: sessionId, studentIds: [stuCse2Id] })).status).toBe(200);

    // After v2 publication, stuCse2 now sees v2 (pass) and v1 is marked superseded
    const stu2AfterPublish = await api.as(stuCse2Token).get(`/api/academics/exams/results?examSessionId=${sessionId}`);
    expect(stu2AfterPublish.status).toBe(200);
    expect(stu2AfterPublish.body.items).toHaveLength(1);
    expect(stu2AfterPublish.body.items[0].currentVersion).toBe(2);
    expect(stu2AfterPublish.body.items[0].result).toBe('pass');

    // Verify v2 published and v1 superseded in version history!
    const versRes = await api.as(t.exam!).get(`/api/academics/exams/results/${sr2._id}/versions`);
    expect(versRes.status).toBe(200);
    expect(versRes.body.versions).toHaveLength(2);
    expect(versRes.body.versions[0].version).toBe(2);
    expect(versRes.body.versions[0].status).toBe('published');
    expect(versRes.body.versions[1].version).toBe(1);
    expect(versRes.body.versions[1].status).toBe('superseded');

    // 6. Analytics returns live 100% pass rate & SGPA histogram after v2 republication
    const analytics = await api.as(t.exam!).get(`/api/academics/exams/results/analytics?examSessionId=${sessionId}`);
    expect(analytics.status).toBe(200);
    expect(analytics.body.totalStudents).toBe(2);
    expect(analytics.body.passedCount).toBe(2);
    expect(analytics.body.passPercent).toBe(100);
    expect(analytics.body.statusBreakdown.published).toBe(2);
  }, 120_000);

  it('AC15.3–15.4: Strict schemas, full CIE completeness guard, multi-session supplementary coexistence, legacy correction CAS & hierarchy guard', async () => {
    // 1. Strict Zod schemas reject allowSubmittedMarks on /compute & /correct
    const badCompute = await api.as(t.exam!).post('/api/academics/exams/results/compute').send({
      examSessionId: sessionId,
      allowSubmittedMarks: true,
    });
    expect(badCompute.status).toBe(400);

    const badCorrect = await api.as(t.principal!).post(`/api/academics/exams/results/${sr1IdSaved}/correct`).send({
      reason: 'Attempt to include unverified submitted marks',
      allowSubmittedMarks: true,
    });
    expect(badCorrect.status).toBe(400);

    // 2. Partial CIE (mid1 present, mid2 component in regulation formula missing mark) MUST block preview & compute
    await Regulation.updateOne(
      { _id: fx.regulation._id },
      {
        $set: {
          cieFormula: {
            totalCIEMarks: 30,
            components: [
              { type: 'mid1', maxMarks: 30, weight: 0.5, aggregation: 'average' },
              { type: 'mid2', maxMarks: 30, weight: 0.5, aggregation: 'average' },
            ],
          },
        },
      },
    );
    await ExternalMark.updateOne(
      { collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuEceId, courseId: course1Id },
      { $set: { markStatus: 'present', marksObtained: 55, result: 'pass', verificationStatus: 'verified' } },
    );
    await InternalAssessment.create({
      collegeId: fx.collegeId,
      courseOfferingId: off1Id,
      name: 'Mid 2 CS501 Missing Mark',
      type: 'mid2',
      maxMarks: 30,
      weightage: 100,
      date: new Date(),
      status: 'finalized',
    });

    const ecePrev = await api.as(t.exam!).post('/api/academics/exams/results/preview').send({
      examSessionId: sessionId,
      studentIds: [stuEceId],
    });
    expect(ecePrev.status).toBe(200);
    expect(ecePrev.body.summary.blockedStudents).toBe(1);
    expect(ecePrev.body.previews[0].blockers.some((b: string) => b.includes('CIE components incomplete'))).toBe(true);

    const eceComp = await api.as(t.exam!).post('/api/academics/exams/results/compute').send({
      examSessionId: sessionId,
      studentIds: [stuEceId],
    });
    expect(eceComp.status).toBe(201);
    expect(eceComp.body.processedCount).toBe(0);
    expect(eceComp.body.skippedIncomplete).toContain(stuEceId);

    // Restore single-component CIE formula for subsequent supplementary test
    await Regulation.updateOne(
      { _id: fx.regulation._id },
      { $set: { cieFormula: { totalCIEMarks: 30, components: [{ type: 'mid1', maxMarks: 30, weight: 1, aggregation: 'average' }] } } },
    );

    // 3. Multi-session supplementary coexistence + dept-verify 409 when policy omits dept_verification + legacy correction CAS
    const cSup = await createTestCourse(fx.collegeId, {
      code: 'CS503-P5',
      name: 'Compilers P5',
      credits: 4,
      regulationId: String(fx.regulation._id),
      departmentId: String(fx.cse._id),
    });
    const fac2 = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    const offSup = await createTestCourseOffering(fx.collegeId, {
      courseId: String(cSup._id),
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId: String(fac2.faculty._id),
    });
    const iaSup = await InternalAssessment.create({
      collegeId: fx.collegeId,
      courseOfferingId: offSup._id,
      name: 'Mid 1 CS503',
      type: 'mid1',
      maxMarks: 30,
      weightage: 100,
      date: new Date(),
      status: 'finalized',
    });
    const stuSup = await createTestStudent(fx.collegeId, {
      branchId: String(fx.cseBranch._id),
      programmeId: String(fx.btech._id),
      batchId: String(fx.batch._id),
    });
    const stuSupId = String(stuSup.student._id);
    await Student.updateOne({ _id: stuSupId }, { $set: { regulationId: fx.regulation._id } });
    await InternalMark.create({ collegeId: fx.collegeId, assessmentId: iaSup._id, studentId: stuSupId, marksObtained: 24, markStatus: 'present' });

    // Seed published regular SemesterResult for sem1 lacking currentVersion + open Backlog
    const legacySr = await SemesterResult.create({
      collegeId: fx.collegeId,
      examSessionId: sessionId,
      studentId: stuSupId,
      semesterId: fx.sem1._id,
      policyId,
      policyVersion: 1,
      attemptType: 'regular',
      sgpa: 0,
      cgpa: 0,
      totalCreditsRegistered: 4,
      totalCreditsEarned: 0,
      backlogs: 1,
      result: 'fail',
      status: 'published',
    });
    await SemesterResult.collection.updateOne({ _id: legacySr._id }, { $unset: { currentVersion: '' } });
    await GradeCard.create({
      collegeId: fx.collegeId,
      examSessionId: sessionId,
      semesterId: fx.sem1._id,
      studentId: stuSupId,
      courseId: cSup._id,
      internalMarks: 24,
      externalMarks: 15,
      totalMarks: 39,
      grade: 'F',
      gradePoints: 0,
      credits: 4,
      result: 'fail',
      attemptType: 'regular',
      attemptNumber: 1,
    });
    await Backlog.create({
      collegeId: fx.collegeId,
      studentId: stuSupId,
      courseId: cSup._id,
      semesterId: fx.sem1._id,
      originalExamType: 'regular',
      attempts: 1,
      currentStatus: 'created',
      examSessionId: sessionId,
    });
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      examSessionId: sessionId,
      studentId: stuSupId,
      semesterId: fx.sem1._id,
      courseId: cSup._id,
      courseOfferingId: offSup._id,
      examType: 'regular',
      isEligible: true,
      feeClearanceStatus: 'cleared',
      status: 'approved',
    });
    await ExternalMark.create({
      collegeId: fx.collegeId,
      examSessionId: sessionId,
      semesterId: fx.sem1._id,
      courseId: cSup._id,
      studentId: stuSupId,
      examType: 'regular',
      maxMarks: 70,
      marksObtained: 15,
      markStatus: 'present',
      result: 'fail',
      verificationStatus: 'verified',
      locked: false,
      entrySource: 'evaluator',
    });

    // Legacy correction CAS succeeds even when currentVersion is unset, AND GradeCard stays at fail until v2 is published
    const legCorr = await api.as(t.principal!).post(`/api/academics/exams/results/${legacySr._id}/correct`).send({
      reason: 'Correction on legacy result lacking currentVersion field',
      markAdjustments: [{ courseId: String(cSup._id), externalMarks: 18, markStatus: 'present' }],
    });
    expect(legCorr.status).toBe(201);
    expect(legCorr.body.resultVersion.version).toBe(2);
    const gcUnpublished = await GradeCard.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: stuSupId, courseId: cSup._id }).lean();
    expect(gcUnpublished?.externalMarks).toBe(15);

    // Supplementary policy omitting dept_verification + supplementary ExamSession on same sem1
    const supPolRes = await api.as(t.admin!).post('/api/academics/exam-policies').send({
      code: 'EXPOL-P5-SUP',
      name: 'Phase 5 Supplementary Policy',
      regulationId: String(fx.regulation._id),
      programmeId: String(fx.btech._id),
      examType: 'supplementary',
      initialVersion: {
        gradeTemplateId: tplId,
        maxMarks: 100,
        internalWeightage: 30,
        externalWeightage: 70,
        practicalWeightage: 0,
        internalMinPercent: 35,
        externalMinPercent: 35,
        overallMinPercent: 40,
        attemptSelection: 'best',
        failedCreditTreatment: 'include_zero_gp',
        excludeAuditCredits: true,
        approvalHierarchy: ['board_review', 'principal_approval', 'published'],
      },
    });
    expect(supPolRes.status).toBe(201);
    expect(
      (await api.as(t.admin!).post(`/api/academics/exam-policies/${supPolRes.body._id}/versions/${supPolRes.body.versions[0]._id}/publish`)).status,
    ).toBe(200);

    const supSessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EXP5-SUP-01',
      name: 'Phase 5 Supplementary Session',
      examType: 'supplementary',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: supPolRes.body._id,
      registrationOpenAt: new Date(Date.now() - 86400_000 * 5).toISOString(),
      registrationCloseAt: new Date(Date.now() + 86400_000 * 5).toISOString(),
      examStartDate: new Date(Date.now() + 86400_000 * 10).toISOString(),
      examEndDate: new Date(Date.now() + 86400_000 * 12).toISOString(),
    });
    expect(supSessRes.status).toBe(201);
    const supSessionId = supSessRes.body._id;

    await ExamRegistration.create({
      collegeId: fx.collegeId,
      examSessionId: supSessionId,
      studentId: stuSupId,
      semesterId: fx.sem1._id,
      courseId: cSup._id,
      courseOfferingId: offSup._id,
      examType: 'supplementary',
      isEligible: true,
      feeClearanceStatus: 'cleared',
      status: 'approved',
    });
    await ExternalMark.create({
      collegeId: fx.collegeId,
      examSessionId: supSessionId,
      semesterId: fx.sem1._id,
      courseId: cSup._id,
      studentId: stuSupId,
      examType: 'supplementary',
      maxMarks: 70,
      marksObtained: 52,
      markStatus: 'present',
      result: 'pass',
      verificationStatus: 'verified',
      locked: false,
      entrySource: 'evaluator',
    });

    const supComp = await api.as(t.exam!).post('/api/academics/exams/results/compute').send({ examSessionId: supSessionId });
    expect(supComp.status).toBe(201);
    expect(supComp.body.processedCount).toBe(1);

    // Policy omits dept_verification -> dept-verify rejected 409!
    expect((await api.as(t.hodCse!).post('/api/academics/exams/results/dept-verify').send({ examSessionId: supSessionId })).status).toBe(409);

    // Direct board-review -> approve -> publish clears the open Backlog without colliding with regular SemesterResult!
    expect((await api.as(t.exam!).post('/api/academics/exams/results/board-review').send({ examSessionId: supSessionId })).status).toBe(200);
    expect((await api.as(t.principal!).post('/api/academics/exams/results/approve').send({ examSessionId: supSessionId })).status).toBe(200);
    expect((await api.as(t.principal!).post('/api/academics/exams/results/publish').send({ examSessionId: supSessionId })).status).toBe(200);

    const sem1ResultsForStu = await SemesterResult.find({ collegeId: fx.collegeId, studentId: stuSupId, semesterId: fx.sem1._id }).lean();
    expect(sem1ResultsForStu).toHaveLength(2);
    const clearedBacklog = await Backlog.findOne({ collegeId: fx.collegeId, studentId: stuSupId, courseId: cSup._id }).lean();
    expect(clearedBacklog?.currentStatus).toBe('cleared');
  }, 120_000);
});
