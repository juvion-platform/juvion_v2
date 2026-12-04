import { InvoiceLineItem } from '../../models/finance/InvoiceLineItem';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Types } from 'mongoose';
import { getTestApp, cleanupTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering } from '../factories/academic.factory';
import { Student } from '../../models/people/Student';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Faculty } from '../../models/people/Faculty';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { AttendanceSummary } from '../../models/academic-ops/AttendanceSummary';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { ExamRegistration, ExamAttemptCounter } from '../../models/academic-ops/ExamRegistration';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { Backlog } from '../../models/academic-ops/Backlog';
import { Notice } from '../../models/juvi/Notice';
import { ExamTimetableReservation } from '../../models/academic-ops/ExamTimetableReservation';
import { Invoice } from '../../models/finance/Invoice';
import { StudentFeeAccount } from '../../models/finance/StudentFeeAccount';
import { Payment } from '../../models/finance/Payment';
import { PaymentTransaction } from '../../models/finance/PaymentTransaction';
import { FinancialHold } from '../../models/finance/FinancialHold';
import { invalidatePolicies } from '../../shared/rbac/cache';
import { loadPinnedSessionPolicy } from '../../modules/academics/exam-policy-pin';
import { generateOrRecoverExamFeeInvoice, applySessionFeeWaiver } from '../../modules/academics/exam-fee-service';

let api: TestApi;
let fx: BaseFixtures;
const t: Record<string, string> = {};

let cseStudent1Id: string;
let cseStudent2Id: string;
let eceStudentId: string;
let student1Token: string;
let course1Id: string;
let course2Id: string;
let off1Id: string;
let off2Id: string;
let facultyId: string;
let room1Id: string;
let gradeTplId: string;
let policyId: string;
let policyVersionId: string;
let sessionId: string;
let suppSessionId: string;

async function makeStaffToken(code: string, persona: string): Promise<string> {
  const person = await Person.create({ collegeId: fx.collegeId, name: code, phone: `97${Math.floor(10000000 + Math.random() * 89999999)}` });
  await Staff.create({
    collegeId: fx.collegeId,
    personId: person._id,
    employeeCode: `E-P2-${code}`,
    designation: code,
    departmentId: fx.cse._id,
    staffType: 'administrative',
    status: 'active',
  });
  const u = await createTestUser({
    collegeId: fx.collegeId,
    role: 'staff',
    personaType: persona,
    name: code,
    email: `${code.toLowerCase()}@exam2.test`,
    personId: String(person._id),
  });
  return u.token;
}

describe('012 Phase 2 â€” Notifications, Registration, Eligibility, Server Fees & Timetables E2E', () => {
  const prevRbac = process.env.RBAC_ENFORCE;

  beforeAll(async () => {
    process.env.E2E_TESTING = '1';
    const app = await getTestApp();
    process.env.RBAC_ENFORCE = 'true';
    api = createTestApi(app);
    fx = await seedBase();
    await invalidatePolicies(fx.collegeId);

    t.admin = fx.admin.token;
    t.principal = fx.principal.token;
    t.exam = await makeStaffToken('EXAM2', 'ST-EXAM');
    t.finance = await makeStaffToken('ACC2', 'ST-ACC');

    const hodPerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD CSE P2', phone: '9555000011' });
    await Faculty.create({
      collegeId: fx.collegeId,
      personId: hodPerson._id,
      employeeCode: 'HOD-CSE-P2',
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
      name: 'HOD CSE P2',
      email: 'hodcse@exam2.test',
      personId: String(hodPerson._id),
    })).token;

    const fac = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    facultyId = String(fac.faculty._id);
    t.faculty = fac.token;

    const baseStu = { branchId: String(fx.cseBranch._id), programmeId: String(fx.btech._id), batchId: String(fx.batch._id) };
    const s1 = await createTestStudent(fx.collegeId, baseStu);
    const s2 = await createTestStudent(fx.collegeId, baseStu);
    const sEce = await createTestStudent(fx.collegeId, { ...baseStu, branchId: String(fx.eceBranch._id) });
    cseStudent1Id = String(s1.student._id);
    cseStudent2Id = String(s2.student._id);
    eceStudentId = String(sEce.student._id);
    student1Token = s1.token!;
    await Student.updateMany(
      { _id: { $in: [cseStudent1Id, cseStudent2Id, eceStudentId] } },
      { $set: { regulationId: fx.regulation._id } },
    );

    const c1 = await createTestCourse(fx.collegeId, { code: 'CS201-P2', name: 'Data Structures P2', regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
    const c2 = await createTestCourse(fx.collegeId, { code: 'CS202-P2', name: 'Algorithms P2', regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
    course1Id = String(c1._id);
    course2Id = String(c2._id);

    const off1 = await createTestCourseOffering(fx.collegeId, {
      courseId: course1Id,
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId,
    });
    const off2 = await createTestCourseOffering(fx.collegeId, {
      courseId: course2Id,
      semesterId: String(fx.sem1._id),
      sectionId: String(fx.cseSection._id),
      facultyId,
    });
    off1Id = String(off1._id);
    off2Id = String(off2._id);

    // Enroll s1 in both courses, s2 in course1 only, eceStudent in course1
    await Enrollment.create([
      { collegeId: fx.collegeId, studentId: cseStudent1Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: cseStudent1Id, courseOfferingId: off2Id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: cseStudent2Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: eceStudentId, courseOfferingId: off1Id, semesterId: fx.sem1._id, status: 'enrolled' },
    ]);

    // Attendance: s1 has 80% in off1, 70% in off2 (condonable band); s2 has 0% in off1
    await AttendanceSummary.create([
      { collegeId: fx.collegeId, studentId: cseStudent1Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, totalClasses: 40, attended: 32, percentage: 80 },
      { collegeId: fx.collegeId, studentId: cseStudent1Id, courseOfferingId: off2Id, semesterId: fx.sem1._id, totalClasses: 40, attended: 28, percentage: 70 },
      { collegeId: fx.collegeId, studentId: cseStudent2Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, totalClasses: 20, attended: 0, percentage: 0 },
    ]);

    const room = await ExamRoom.create({
      collegeId: fx.collegeId,
      code: 'RM-P2-101',
      name: 'Hall 101',
      building: 'Main',
      floor: 1,
      capacity: 60,
      status: 'active',
    });
    room1Id = String(room._id);

    const gtRes = await api.as(t.admin!).post('/api/academics/exam-config/grade-templates').send({
      name: 'P2 Grade Scale',
      scheme: 'absolute',
      basis: 'percentage',
      maxMarks: 100,
      bands: [
        { letter: 'O', minValue: 90, gradePoint: 10 },
        { letter: 'A', minValue: 70, gradePoint: 8 },
        { letter: 'C', minValue: 40, gradePoint: 5 },
        { letter: 'F', minValue: 0, gradePoint: 0 },
      ],
    });
    expect(gtRes.status).toBe(201);
    gradeTplId = gtRes.body._id;

    const polRes = await api.as(t.admin!).post('/api/academics/exam-policies').send({
      code: 'EXPOL-P2-REG',
      name: 'Phase 2 Policy',
      regulationId: String(fx.regulation._id),
      programmeId: String(fx.btech._id),
      examType: 'regular',
      initialVersion: {
        gradeTemplateId: gradeTplId,
        minAttendancePercent: 75,
        condonationMinPercent: 65,
        feeClearanceRequired: true,
        maxAttempts: 2,
        allowApprovedExceptions: true,
        feeConfig: {
          regularFeeAmount: 1000,
          supplementaryFeePerCourse: 400,
          improvementFeePerCourse: 600,
          practicalFeePerCourse: 200,
          condonationFeeAmount: 500,
          feeBasis: 'mixed',
          lateFeeAmount: 250,
          waiverSupported: true,
        },
      },
    });
    expect(polRes.status).toBe(201);
    policyId = polRes.body._id;
    policyVersionId = polRes.body.versions[0]._id;

    const pubPol = await api.as(t.admin!).post(`/api/academics/exam-policies/${policyId}/versions/${policyVersionId}/publish`).send({});
    expect(pubPol.status).toBe(200);

    const now = new Date();
    const sessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EX-P2-REG-01',
      name: 'Phase 2 Regular Session',
      examType: 'regular',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: policyId,
      registrationOpenAt: new Date(now.getTime() - 5 * 86_400_000).toISOString(),
      registrationCloseAt: new Date(now.getTime() + 10 * 86_400_000).toISOString(),
      lateRegistrationCloseAt: new Date(now.getTime() + 14 * 86_400_000).toISOString(),
      examStartDate: new Date(now.getTime() + 20 * 86_400_000).toISOString(),
      examEndDate: new Date(now.getTime() + 35 * 86_400_000).toISOString(),
    });
    expect(sessRes.status).toBe(201);
    sessionId = sessRes.body._id;
    await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'registration_open' });

    const suppPolRes = await api.as(t.admin!).post('/api/academics/exam-policies').send({
      code: 'EXPOL-P2-SUPP',
      name: 'Phase 2 Supp Policy',
      regulationId: String(fx.regulation._id),
      programmeId: String(fx.btech._id),
      examType: 'supplementary',
      initialVersion: {
        gradeTemplateId: gradeTplId,
        maxAttempts: 2,
        feeConfig: { regularFeeAmount: 0, supplementaryFeePerCourse: 400, improvementFeePerCourse: 500, lateFeeAmount: 100, waiverSupported: true },
      },
    });
    expect(suppPolRes.status).toBe(201);
    const suppPolId = suppPolRes.body._id;
    const suppVer = suppPolRes.body.versions[0]._id;
    await api.as(t.admin!).post(`/api/academics/exam-policies/${suppPolId}/versions/${suppVer}/publish`).send({});

    const suppRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EX-P2-SUPP-01',
      name: 'Phase 2 Supp Session',
      examType: 'supplementary',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: suppPolId,
      registrationOpenAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
      registrationCloseAt: new Date(now.getTime() + 5 * 86_400_000).toISOString(),
      examStartDate: new Date(now.getTime() + 40 * 86_400_000).toISOString(),
      examEndDate: new Date(now.getTime() + 48 * 86_400_000).toISOString(),
    });
    suppSessionId = suppRes.body._id;
    await api.as(t.exam!).post(`/api/academics/exam-sessions/${suppSessionId}/transition`).send({ targetStatus: 'registration_open' });
  }, 300_000);

  afterAll(async () => {
    process.env.RBAC_ENFORCE = prevRbac;
    await cleanupTestApp();
  });

  it('Notifications + Juvi Bridge: enforces principal approval, idempotent publishing, self-scope visibility, and genuine publisherScope', async () => {
    const draft = await api.as(t.exam!).post('/api/academics/exams/notifications').send({
      examSessionId: sessionId,
      title: 'P2 Registration Window Open',
      body: 'Please submit forms before the due date.',
      category: 'registration_open',
      priority: 'important',
      targetCriteria: { programmeIds: [String(fx.btech._id)], departmentIds: [], semesterIds: [] },
      attachments: [],
    });
    expect(draft.status).toBe(201);
    const notifId = draft.body._id;

    // Faculty cannot publish / create notifications
    expect((await api.as(t.faculty!).post('/api/academics/exams/notifications').send({ examSessionId: sessionId, title: 'x', body: 'y', category: 'general' })).status).toBe(403);
    // ST-EXAM cannot approve
    expect((await api.as(t.exam!).post(`/api/academics/exams/notifications/${notifId}/approve`).send({})).status).toBe(403);
    // Cannot publish while still draft
    expect((await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/publish`).send({})).status).toBe(409);

    // Student does not see unpublished drafts
    const stuPre = await api.as(student1Token).get('/api/academics/exams/notifications');
    expect([200, 403]).toContain(stuPre.status);
    if (stuPre.status === 200) expect(stuPre.body.items).toHaveLength(0);

    // Principal approves -> publishes to Juvi -> idempotent repeat
    expect((await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/approve`).send({ reason: 'Verified circular' })).status).toBe(200);
    const approvedEdit = await api.as(t.exam!).put(`/api/academics/exams/notifications/${notifId}`).send({ body: 'Please submit the completed form before the due date.' });
    expect(approvedEdit.status).toBe(200);
    expect(approvedEdit.body.status).toBe('draft');
    expect(approvedEdit.body.approvedAt).toBeUndefined();
    expect((await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/publish`).send({})).status).toBe(409);
    expect((await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/approve`).send({})).status).toBe(200);
    const pub1 = await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/publish`).send({});
    expect(pub1.status).toBe(200);
    const pub2 = await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/publish`).send({});
    expect(pub2.status).toBe(200);
    expect(pub2.body.alreadyPublished).toBe(true);
    expect(await Notice.countDocuments({ collegeId: fx.collegeId, title: 'P2 Registration Window Open' })).toBe(1);

    // Editing a published notification MUST reset status to 'draft', bump revision, and block re-publish until re-approved
    const editPub = await api.as(t.exam!).put(`/api/academics/exams/notifications/${notifId}`).send({
      title: 'P2 Registration Window Extended',
      reason: 'Updated closing notice',
    });
    expect(editPub.status).toBe(200);
    expect(editPub.body.status).toBe('draft');
    expect(editPub.body.currentRevision).toBe(2);
    expect((await api.as(t.principal!).post(`/api/academics/exams/notifications/${notifId}/publish`).send({})).status).toBe(409);
  }, 300_000);

  it('Registrations, Attempt Limits, Eligibility, Condonation & Server Fees: enforces policy pin, preserves AttendanceSummary, recovers crash-safely', async () => {
    // 1. Legacy bypasses remain closed cleanly
    expect((await api.as(t.admin!).post('/api/academics/exam-registrations').send({ studentId: cseStudent1Id, courseOfferingId: off1Id, semesterId: String(fx.sem1._id), examType: 'regular' })).status).toBe(409);
    expect((await api.as(t.admin!).post('/api/academics/exam-fees/generate').send({ studentId: cseStudent1Id, semesterId: String(fx.sem1._id), examType: 'regular', feeAmount: 999 })).status).toBe(400);
    expect((await api.as(t.admin!).post('/api/academics/supplementary-exams/schedule').send({ semesterId: String(fx.sem1._id) })).status).toBe(409);
    expect((await api.as(t.admin!).post('/api/academics/hall-tickets/generate').send({ semesterId: String(fx.sem1._id), examType: 'regular' })).status).toBe(409);

    // 2. Preview + Commit Registrations (HOD department isolated: CSE HOD sees only CSE students)
    const previewHod = await api.as(t.hodCse!).post('/api/academics/exams/registrations/preview').send({ examSessionId: sessionId, mode: 'cohort' });
    expect(previewHod.status).toBe(200);
    expect(previewHod.body.rows.some((i: any) => i.studentId === eceStudentId)).toBe(false);

    const commitRes = await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({ examSessionId: sessionId, mode: 'cohort' });
    expect(commitRes.status).toBe(201);
    expect(commitRes.body.createdCount).toBe(4); // s1 (2) + s2 (1) + ece (1)

    // Idempotent repeat commit creates 0 duplicates and keeps attemptsUsed = 1
    const repeatCommit = await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({ examSessionId: sessionId, mode: 'cohort' });
    expect(repeatCommit.status).toBe(201);
    expect(repeatCommit.body.createdCount).toBe(0);
    const counter = await ExamAttemptCounter.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, courseId: course1Id }).lean();
    expect(counter?.attemptsUsed).toBe(1);

    // 3. Eligibility + Condonation without mutating factual AttendanceSummary
    const verifyRes = await api.as(t.exam!).post('/api/academics/exams/eligibility/verify').send({ examSessionId: sessionId });
    expect(verifyRes.status).toBe(200);
    const s1Off2Reg = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent1Id, courseOfferingId: off2Id }).lean();
    expect(s1Off2Reg?.eligibilityStatus).toBe('pending_verification'); // fee evidence unknown + 70% condonable
    const s2PreReg = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent2Id, courseOfferingId: off1Id }).lean();
    expect(s2PreReg?.eligibilityStatus).toBe('ineligible'); // 0% attendance < 65% floor

    const condSub = await api.as(t.exam!).post('/api/academics/exams/condonations').send({
      examSessionId: sessionId,
      studentId: cseStudent1Id,
      courseOfferingId: off2Id,
      semesterId: String(fx.sem1._id),
      reason: 'medical',
      description: 'Medical leave verified',
      classesRequested: 3,
    });
    expect(condSub.status).toBe(201);

    // ST-EXAM cannot approve condonation
    expect((await api.as(t.exam!).post(`/api/academics/exams/condonations/${condSub.body._id}/review`).send({ decision: 'approved' })).status).toBe(403);
    expect((await api.as(t.exam!).put(`/api/academics/condonation-requests/${condSub.body._id}/resolve`).send({ approved: true, remarks: 'hack' })).status).toBe(403);

    // Principal approves condonation -> AttendanceSummary percentage MUST STAY 70 (factual!)
    const condApp = await api.as(t.principal!).post(`/api/academics/exams/condonations/${condSub.body._id}/review`).send({
      decision: 'approved',
      reviewRemarks: 'Approved by Principal',
    });
    expect(condApp.status).toBe(200);
    const sumAfter = await AttendanceSummary.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, courseOfferingId: off2Id }).lean();
    expect(sumAfter?.percentage).toBe(70);
    expect(sumAfter?.attended).toBe(28);

    // 4. Staged crash recovery + Server-Calculated Fee Invoice + Finance payment reconciliation
    const pinned = await loadPinnedSessionPolicy(fx.collegeId, sessionId);
    await expect(generateOrRecoverExamFeeInvoice(fx.collegeId, cseStudent1Id, pinned, 'improvement', undefined, { userName: 'wrong-kind-test' })).rejects.toThrow('Fee kind must match');
    // Simulate interrupted crash after_lines -> Invoice stays initializing and StudentFeeAccount not double-charged on recovery
    await expect(
      generateOrRecoverExamFeeInvoice(fx.collegeId, cseStudent1Id, pinned, 'regular', undefined, { userName: 'crash-test' }, 'after_lines'),
    ).rejects.toThrow(/Injected crash/);
    const initInv = await Invoice.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, examSessionId: sessionId }).lean();
    expect(initInv?.status).toBe('initializing');

    // Finance generic routes MUST block mutation/deletion/write-off on 'initializing' invoices (409) and block students on /finance/exam-fees/outstanding (403)
    // Use a schema-valid mutation so this reaches the initializing-invoice guard.
    expect((await api.as(t.finance!).put(`/api/finance/invoices/${initInv!._id}`).send({ totalAmount: 1 })).status).toBe(409);
    expect((await api.as(t.finance!).delete(`/api/finance/invoices/${initInv!._id}`)).status).toBe(409);
    expect((await api.as(t.finance!).post(`/api/finance/invoices/${initInv!._id}/write-off`).send({ reason: 'bad', approvedBy: 'fin' })).status).toBe(409);
    expect((await api.as(student1Token).get(`/api/finance/exam-fees/outstanding?examSessionId=${sessionId}`)).status).toBe(403);

    // Recover via Finance endpoint /api/finance/exam-fees/generate
    const finGen = await api.as(t.finance!).post('/api/finance/exam-fees/generate').send({ examSessionId: sessionId, studentIds: [cseStudent1Id] });
    expect(finGen.status).toBe(201);
    const recoveredInv = await Invoice.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, examSessionId: sessionId }).lean();
    expect(recoveredInv?.status).toBe('generated');
    const feeAcct = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id }).lean();
    expect(feeAcct?.appliedInvoiceIds?.map(String)).toContain(String(recoveredInv!._id));

    // Also generate condonation fee invoice
    const condGen = await api.as(t.finance!).post('/api/finance/exam-fees/generate').send({ examSessionId: sessionId, feeKind: 'condonation', studentIds: [cseStudent1Id] });
    expect(condGen.status).toBe(201);
    const condInv = await Invoice.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, examSessionId: sessionId, examFeeKind: 'condonation' }).lean();
    expect(condInv?.totalAmount).toBe(500);

    // Pay both invoices via Payment and reconcile
    await Payment.create([
      {
        collegeId: fx.collegeId, receiptNumber: 'RCPT-P2-REG1', studentId: cseStudent1Id, invoiceId: recoveredInv!._id,
        amount: recoveredInv!.netPayable ?? recoveredInv!.totalAmount, paymentMode: 'upi', status: 'success',
      },
      {
        collegeId: fx.collegeId, receiptNumber: 'RCPT-P2-COND1', studentId: cseStudent1Id, invoiceId: condInv!._id,
        amount: condInv!.netPayable ?? condInv!.totalAmount, paymentMode: 'upi', status: 'success',
      },
    ]);
    const recRes = await api.as(t.finance!).post('/api/finance/exam-fees/reconcile').send({ examSessionId: sessionId, studentIds: [cseStudent1Id] });
    expect(recRes.status).toBe(200);
    expect(recRes.body.clearedCount).toBe(1);

    const verAfterPay = await api.as(t.exam!).post('/api/academics/exams/eligibility/verify').send({ examSessionId: sessionId, studentId: cseStudent1Id });
    expect(verAfterPay.status).toBe(200);
    const s1Off1After = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent1Id, courseOfferingId: off1Id }).lean();
    const s1Off2After = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent1Id, courseOfferingId: off2Id }).lean();
    expect(s1Off1After?.eligibilityStatus).toBe('eligible');
    expect(s1Off2After?.eligibilityStatus).toBe('eligible');
    expect(s1Off2After?.isEligible).toBe(true);

    // Approval must re-read payment evidence, not trust a cached eligibility flag.
    await Payment.updateOne({ collegeId: fx.collegeId, receiptNumber: 'RCPT-P2-REG1' }, { $set: { status: 'failed' } });
    expect((await api.as(t.principal!).post(`/api/academics/exams/registrations/${s1Off1After!._id}/transition`).send({ action: 'approve', reason: 'Verify live payment evidence' })).status).toBe(409);
    await Payment.updateOne({ collegeId: fx.collegeId, receiptNumber: 'RCPT-P2-REG1' }, { $set: { status: 'success' } });
    expect((await api.as(t.principal!).post(`/api/academics/exams/registrations/${s1Off1After!._id}/transition`).send({ action: 'approve', reason: 'Evidence verified by principal' })).status).toBe(200);

    // Exception cannot bypass unpaid / zero-attendance / financial hold!
    const hold = await FinancialHold.create({ collegeId: fx.collegeId, studentId: cseStudent2Id, defaulterRecordId: new Types.ObjectId(), holdType: 'exam_debarment', holdStatus: 'active', effectiveDate: new Date(), metadata: { reason: 'Unpaid tuition' } });
    const s2Reg = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent2Id }).lean();
    expect((await api.as(t.exam!).post(`/api/academics/exams/eligibility/${s2Reg!._id}/exception`).send({ reason: 'Not approver' })).status).toBe(403);
    const excRes = await api.as(t.principal!).post(`/api/academics/exams/eligibility/${s2Reg!._id}/exception`).send({ reason: 'Exceptional medical waiver' });
    expect(excRes.status).toBe(200);
    // Still ineligible because fees are not cleared and FinancialHold is active!
    expect(excRes.body.registration?.eligibilityStatus).toBe('ineligible');
    expect(excRes.body.decision?.status).toBe('ineligible');
    await FinancialHold.deleteOne({ _id: hold._id });

    // Partial waiver on cseStudent2 preserves StudentFeeAccount totalWaived + balance invariant cleanly AND reconciles InvoiceLineItem
    const finGen2 = await api.as(t.finance!).post('/api/finance/exam-fees/generate').send({ examSessionId: sessionId, studentIds: [cseStudent2Id] });
    expect(finGen2.status).toBe(201);
    const partialWaiverRes = await api.as(t.principal!).post('/api/academics/exams/fees/waiver').send({
      examSessionId: sessionId,
      studentId: cseStudent2Id,
      fullWaiver: false,
      waiverAmount: 200,
      reason: 'Partial hardship waiver',
    });
    expect(partialWaiverRes.status).toBe(200);
    const s2AcctAfterWaiver = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: cseStudent2Id }).lean();
    expect(s2AcctAfterWaiver?.totalWaived).toBe(200);
    expect((s2AcctAfterWaiver?.totalDue ?? 0) - (s2AcctAfterWaiver?.totalWaived ?? 0) - (s2AcctAfterWaiver?.totalPaid ?? 0)).toBe(s2AcctAfterWaiver?.balance ?? 0);
    const s2InvAfterWaiver = await Invoice.findById(partialWaiverRes.body.invoiceId).lean();
    const s2LinesAfterWaiver = await InvoiceLineItem.find({ collegeId: fx.collegeId, invoiceId: partialWaiverRes.body.invoiceId, status: { $ne: 'cancelled' } }).lean();
    expect(s2LinesAfterWaiver.reduce((s, li) => s + li.netAmount, 0)).toBe(s2InvAfterWaiver?.netPayable);

    // Mirrored PaymentTransaction with same transactionRef as Payment must NOT double-count paid paise
    const mirrorTxn = await PaymentTransaction.create({
      collegeId: fx.collegeId,
      studentId: cseStudent2Id,
      invoiceId: partialWaiverRes.body.invoiceId,
      amount: 900,
      channel: 'upi',
      paymentMode: 'upi',
      transactionRef: 'RCPT-P2-MIRROR-1',
      reconciliationStatus: 'matched',
      paymentDate: new Date(),
    });
    const realPay = await Payment.create({
      collegeId: fx.collegeId,
      receiptNumber: 'RCPT-P2-MIRROR-1',
      transactionRef: 'RCPT-P2-MIRROR-1',
      studentId: cseStudent2Id,
      invoiceId: partialWaiverRes.body.invoiceId,
      amount: 900,
      paymentMode: 'upi',
      status: 'success',
    });
    // Attempting a waiver larger than remaining unpaid (100) must fail closed (409) instead of driving StudentFeeAccount negative
    const overWaive = await api.as(t.principal!).post('/api/academics/exams/fees/waiver').send({
      examSessionId: sessionId,
      studentId: cseStudent2Id,
      fullWaiver: true,
      reason: 'Cannot waive already paid amount',
    });
    expect(overWaive.status).toBe(409);
    await PaymentTransaction.deleteOne({ _id: mirrorTxn._id });
    await Payment.deleteOne({ _id: realPay._id });

    // Cleared backlog must NOT be eligible for supplementary commit
    await Backlog.create({ collegeId: fx.collegeId, studentId: cseStudent2Id, courseId: course2Id, semesterId: fx.sem1._id, originalExamType: 'regular', attempts: 1, currentStatus: 'cleared' });
    const clearedBacklogCommit = await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({
      examSessionId: suppSessionId,
      mode: 'backlog',
      studentIds: [cseStudent2Id],
      courseIds: [course2Id],
    });
    expect(clearedBacklogCommit.status).toBe(201);
    expect(clearedBacklogCommit.body.createdCount).toBe(0);

    // 5. Backlog maxAttempts enforcement across sessions (maxAttempts = 2)
    await Backlog.create({ collegeId: fx.collegeId, studentId: cseStudent1Id, courseId: course1Id, semesterId: fx.sem1._id, originalExamType: 'regular', attempts: 1, currentStatus: 'created' });
    const sup1 = await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({ examSessionId: suppSessionId, mode: 'backlog', studentIds: [cseStudent1Id], courseIds: [course1Id] });
    expect(sup1.status).toBe(201);
    expect(sup1.body.createdCount).toBe(1); // Attempt #2 allowed

    // Cancel sup1 with countsTowardAttemptLimit: false and verify counter decrements -> reactivation works
    const supReg = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: suppSessionId, studentId: cseStudent1Id }).lean();
    await api.as(t.exam!).post(`/api/academics/exams/registrations/${supReg!._id}/transition`).send({ action: 'cancel', countsTowardAttemptLimit: false, reason: 'Testing release' });
    const cntAfterCancel = await ExamAttemptCounter.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, courseId: course1Id }).lean();
    expect(cntAfterCancel?.attemptsUsed).toBe(1);

    const reactivate = await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({ examSessionId: suppSessionId, mode: 'backlog', studentIds: [cseStudent1Id], courseIds: [course1Id] });
    expect(reactivate.status).toBe(201);
    expect(reactivate.body.reactivatedCount).toBe(1);
    const cntFinal = await ExamAttemptCounter.findOne({ collegeId: fx.collegeId, studentId: cseStudent1Id, courseId: course1Id }).lean();
    expect(cntFinal?.attemptsUsed).toBe(2);
  }, 300_000);

  it('registration approval and explicit cohort selectors cannot bypass authority or session boundaries', async () => {
    const reg = await ExamRegistration.findOne({ collegeId: fx.collegeId, examSessionId: sessionId, studentId: cseStudent1Id, courseOfferingId: off1Id }).lean();
    expect(reg).toBeTruthy();
    expect((await api.as(t.exam!).post(`/api/academics/exams/registrations/${reg!._id}/transition`).send({ action: 'approve' })).status).toBe(403);
    for (const selector of ['programmeId', 'departmentId', 'semesterId']) {
      const response = await api.as(t.admin!).post('/api/academics/exams/registrations/preview').send({ examSessionId: sessionId, [selector]: String(new Types.ObjectId()) });
      expect(response.status, selector).toBe(400);
    }
  });

  it('Timetable CAS: detects room/invigilator/student overlaps, blocks ST-EXAM publish, revises, cancels, and exports PDF+CSV', async () => {
    const sessDoc = await api.as(t.exam!).get(`/api/academics/exam-sessions/${sessionId}`);
    const examDate1 = new Date(new Date(sessDoc.body.examStartDate).getTime() + 86_400_000).toISOString();
    const examDate2 = new Date(new Date(sessDoc.body.examStartDate).getTime() + 2 * 86_400_000).toISOString();

    const d1 = await api.as(t.exam!).post('/api/academics/exams/timetables/draft').send({
      examSessionId: sessionId,
      semesterId: String(fx.sem1._id),
      courseId: course1Id,
      date: examDate1,
      startTime: '09:30',
      endTime: '12:30',
      roomId: room1Id,
      invigilatorIds: [facultyId],
    });
    expect(d1.status).toBe(201);

    // Same student cohort (s1 enrolled in both course1 & course2) OR same room OR same invigilator overlaps -> 409!
    const clash = await api.as(t.exam!).post('/api/academics/exams/timetables/draft').send({
      examSessionId: sessionId,
      semesterId: String(fx.sem1._id),
      courseId: course2Id,
      date: examDate1,
      startTime: '10:00',
      endTime: '13:00',
      roomId: room1Id,
    });
    expect(clash.status).toBe(409);

    // Different date succeeds cleanly
    const d2 = await api.as(t.exam!).post('/api/academics/exams/timetables/draft').send({
      examSessionId: sessionId,
      semesterId: String(fx.sem1._id),
      courseId: course2Id,
      date: examDate2,
      startTime: '09:30',
      endTime: '12:30',
      roomId: room1Id,
    });
    expect(d2.status).toBe(201);

    // ST-EXAM cannot approve or publish
    expect((await api.as(t.exam!).post(`/api/academics/exams/timetables/${d1.body._id}/approve`).send({})).status).toBe(403);
    expect((await api.as(t.exam!).post(`/api/academics/exams/timetables/${d1.body._id}/publish`).send({})).status).toBe(403);

    // Generic CRUD cannot publish or edit published schedule
    expect((await api.as(t.admin!).put(`/api/academics/exam-schedules/${d1.body._id}`).send({ status: 'scheduled' })).status).toBe(409);

    // Principal approves & publishes d1
    expect((await api.as(t.principal!).post(`/api/academics/exams/timetables/${d1.body._id}/approve`).send({})).status).toBe(200);
    const publications = await Promise.all([1, 2].map(() => api.as(t.principal!).post(`/api/academics/exams/timetables/${d1.body._id}/publish`).send({})));
    expect(publications.map(response => response.status).sort((a, b) => a - b)).toEqual([200, 409]);
    const reservation = await ExamTimetableReservation.findOne({ collegeId: fx.collegeId, dateKey: examDate1.slice(0, 10) }).lean();
    expect(reservation?.entries.some(entry => String(entry.examScheduleId) === d1.body._id)).toBe(true);

    // Self-scoped student sees only published ('scheduled'), not draft d2
    const stuTt = await api.as(student1Token).get(`/api/academics/exams/timetables?examSessionId=${sessionId}`);
    if (stuTt.status === 200) {
      expect(stuTt.body.items.every((x: any) => x.status === 'scheduled')).toBe(true);
    }
    const schedList = await api.as(student1Token).get('/api/academics/exam-schedules');
    expect(schedList.status).toBe(200);
    expect(schedList.body.items.every((x: any) => x.status === 'scheduled')).toBe(true);

    // Revise published schedule
    const revRes = await api.as(t.exam!).post(`/api/academics/exams/timetables/${d1.body._id}/revise`).send({
      startTime: '10:00',
      endTime: '13:00',
      reason: 'Hall maintenance reschedule',
      notifyStudents: false,
    });
    expect(revRes.status).toBe(200);
    expect(revRes.body.revisionNumber).toBe(2);

    // Concurrent published revisions moving dates must fence via ExamSchedule CAS so the loser leaves ZERO reservation state
    const examDate3 = new Date(new Date(sessDoc.body.examStartDate).getTime() + 3 * 86_400_000).toISOString();
    const examDate4 = new Date(new Date(sessDoc.body.examStartDate).getTime() + 4 * 86_400_000).toISOString();
    const [raceA, raceB] = await Promise.all([
      api.as(t.exam!).post(`/api/academics/exams/timetables/${d1.body._id}/revise`).send({
        date: examDate3,
        startTime: '14:00',
        endTime: '17:00',
        reason: 'Concurrent revision race A',
        notifyStudents: false,
      }),
      api.as(t.exam!).post(`/api/academics/exams/timetables/${d1.body._id}/revise`).send({
        date: examDate4,
        startTime: '14:00',
        endTime: '17:00',
        reason: 'Concurrent revision race B',
        notifyStudents: false,
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 409]);
    const winnerRes = raceA.status === 200 ? raceA : raceB;
    const loserDateKey = (raceA.status === 200 ? examDate4 : examDate3).slice(0, 10);
    const winnerDateKey = new Date(winnerRes.body.date).toISOString().slice(0, 10);
    const winnerReservation = await ExamTimetableReservation.findOne({ collegeId: fx.collegeId, dateKey: winnerDateKey }).lean();
    const loserReservation = await ExamTimetableReservation.findOne({ collegeId: fx.collegeId, dateKey: loserDateKey }).lean();
    const oldReservation = await ExamTimetableReservation.findOne({ collegeId: fx.collegeId, dateKey: examDate1.slice(0, 10) }).lean();
    expect(winnerReservation?.entries.some(e => String(e.examScheduleId) === d1.body._id)).toBe(true);
    expect(loserReservation?.entries.some(e => String(e.examScheduleId) === d1.body._id) ?? false).toBe(false);
    expect(oldReservation?.entries.some(e => String(e.examScheduleId) === d1.body._id) ?? false).toBe(false);

    // Export PDF and CSV
    const pdfRes = await api.as(t.exam!).get(`/api/academics/exams/timetables/export/pdf?examSessionId=${sessionId}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');

    const csvRes = await api.as(t.exam!).get(`/api/academics/exams/timetables/export/csv?examSessionId=${sessionId}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('CS201-P2');

    // Cancel d2 releases slot; second cancel hits CAS / already cancelled 409
    expect((await api.as(t.exam!).post(`/api/academics/exams/timetables/${d2.body._id}/cancel`).send({ reason: 'Course deferred' })).status).toBe(200);
    const cancelledRow = await ExamSchedule.findById(d2.body._id).lean();
    expect(cancelledRow?.status).toBe('cancelled');
    expect((await api.as(t.exam!).post(`/api/academics/exams/timetables/${d2.body._id}/cancel`).send({ reason: 'Duplicate cancel' })).status).toBe(409);
  }, 300_000);

  it('Gate 2 regression: legacy exam fee & condonation bypasses disabled, initializing W03 guards enforced, and sequential waivers reconcile cleanly', async () => {
    // 1. Legacy Finance & un-sessioned condonation endpoints fail closed with 409
    expect(
      (await api.as(t.finance!).post('/api/finance/invoices/exam').send({ studentId: cseStudent2Id, semesterId: String(fx.sem1._id), examType: 'regular' })).status,
    ).toBe(409);
    expect(
      (await api.as(t.finance!).post('/api/finance/invoices/batch/exam').send({ semesterId: String(fx.sem1._id), examType: 'regular', feeAmount: 1, studentIds: [cseStudent2Id] })).status,
    ).toBe(409);
    expect(
      (await api.as(t.admin!).post('/api/academics/condonation-requests').send({
        studentId: cseStudent2Id,
        courseOfferingId: off1Id,
        semesterId: String(fx.sem1._id),
        reason: 'medical',
        description: 'Legacy bypass attempt',
        classesRequested: 3,
      })).status,
    ).toBe(409);

    // 2. W03 lifecycle mutations reject staging 'initializing' and session exam invoices
    const initInv = await Invoice.create({
      collegeId: fx.collegeId,
      invoiceNumber: `INV-INIT-${Date.now()}`,
      studentId: cseStudent2Id,
      type: 'fee',
      items: [{ description: 'Staging item', amount: 500 }],
      totalAmount: 500,
      netPayable: 500,
      dueDate: new Date(Date.now() + 86_400_000),
      status: 'initializing',
      semesterId: fx.sem1._id,
      examSessionId: new Types.ObjectId(sessionId),
      examFeeKind: 'condonation',
    });
    const initLine = await InvoiceLineItem.create({
      collegeId: fx.collegeId,
      invoiceId: initInv._id,
      description: 'Staging item',
      grossAmount: 500,
      netAmount: 500,
      status: 'active',
    });
    const orphanTxn = await PaymentTransaction.create({
      collegeId: fx.collegeId,
      studentId: cseStudent2Id,
      invoiceId: new Types.ObjectId(),
      amount: 500,
      channel: 'upi',
      paymentMode: 'upi',
      reconciliationStatus: 'discrepancy',
      paymentDate: new Date(),
    });

    expect((await api.as(t.finance!).post(`/api/finance/invoices/${initInv._id}/adjust`).send({ reason: 'Test', adjustments: [{ lineItemId: String(initLine._id), newAmount: 100, reason: 'Test' }] })).status).toBe(409);
    expect((await api.as(t.finance!).post(`/api/finance/invoices/${initInv._id}/dispute`).send({ disputeReason: 'Dispute initializing' })).status).toBe(409);
    expect((await api.as(t.finance!).post(`/api/finance/invoices/${initInv._id}/write-off`).send({ reason: 'Write off initializing', approvedBy: 'Finance' })).status).toBe(409);
    expect((await api.as(t.finance!).post(`/api/finance/payments/${orphanTxn._id}/match`).send({ invoiceId: String(initInv._id) })).status).toBe(409);

    await PaymentTransaction.deleteOne({ _id: orphanTxn._id });
    await InvoiceLineItem.deleteOne({ _id: initLine._id });
    await Invoice.deleteOne({ _id: initInv._id });

    // Session exam invoice cannot be adjusted or written off via W03 routes
    const activeExamInv = await Invoice.findOne({ collegeId: fx.collegeId, studentId: cseStudent2Id, examSessionId: sessionId, isActiveExamInvoice: true }).lean();
    expect(activeExamInv).toBeTruthy();
    const activeLine = await InvoiceLineItem.findOne({ collegeId: fx.collegeId, invoiceId: activeExamInv!._id }).lean();
    expect((await api.as(t.finance!).post(`/api/finance/invoices/${activeExamInv!._id}/adjust`).send({ reason: 'Bypass', adjustments: [{ lineItemId: String(activeLine!._id), newAmount: 1, reason: 'Bypass' }] })).status).toBe(409);
    expect((await api.as(t.finance!).post(`/api/finance/invoices/${activeExamInv!._id}/write-off`).send({ reason: 'Bypass', approvedBy: 'Finance' })).status).toBe(409);

    // 3. Sequential waiver updates keep StudentFeeAccount exact and downgrade paid->generated on reduction
    const wFull = await api.as(t.principal!).post('/api/academics/exams/fees/waiver').send({
      examSessionId: sessionId,
      studentId: cseStudent2Id,
      fullWaiver: true,
      reason: 'Temporary full waiver',
    });
    expect(wFull.status).toBe(200);
    const invFull = await Invoice.findById(activeExamInv!._id).lean();
    expect(invFull?.status).toBe('paid');

    const wReduced = await api.as(t.principal!).post('/api/academics/exams/fees/waiver').send({
      examSessionId: sessionId,
      studentId: cseStudent2Id,
      fullWaiver: false,
      waiverAmount: 100,
      reason: 'Reduce waiver to 100',
    });
    expect(wReduced.status).toBe(200);
    const invReduced = await Invoice.findById(activeExamInv!._id).lean();
    expect(invReduced?.status).toBe('generated');
    expect(invReduced?.concessionApplied).toBe(100);
    const acctAfterReduce = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: cseStudent2Id }).lean();
    expect(acctAfterReduce?.totalWaived).toBe(100);
    expect((acctAfterReduce?.totalDue ?? 0) - 100 - (acctAfterReduce?.totalPaid ?? 0)).toBe(acctAfterReduce?.balance ?? 0);

    // 4. HOD notification creation auto-scopes empty departmentIds to HOD's department and blocks cross-department targets
    const hodNotifOk = await api.as(t.hodCse!).post('/api/academics/exams/notifications').send({
      examSessionId: sessionId,
      title: 'CSE Exam Instructions',
      body: 'Bring college ID card to CSE examination hall.',
      category: 'announcement',
      priority: 'routine',
      targetCriteria: { programmeIds: [], departmentIds: [], semesterIds: [] },
      attachments: [],
    });
    expect(hodNotifOk.status).toBe(201);
    expect(hodNotifOk.body.targetCriteria?.departmentIds?.map(String)).toEqual([String(fx.cse._id)]);

    const hodNotifCross = await api.as(t.hodCse!).post('/api/academics/exams/notifications').send({
      examSessionId: sessionId,
      title: 'Cross-Dept Target',
      body: 'Should be blocked.',
      category: 'announcement',
      priority: 'routine',
      targetCriteria: { programmeIds: [], departmentIds: [String(new Types.ObjectId())], semesterIds: [] },
      attachments: [],
    });
    expect(hodNotifCross.status).toBe(403);
  }, 300_000);
  it('recovers the original invoice after a posted debit even when registrations change', async () => {
    const pinned = await loadPinnedSessionPolicy(fx.collegeId, sessionId);
    const actor = { userName: 'recovery-regression' };
    await expect(
      generateOrRecoverExamFeeInvoice(fx.collegeId, eceStudentId, pinned, 'regular', undefined, actor, 'after_account'),
    ).rejects.toThrow('Injected crash');
    const before = await Invoice.findOne({ collegeId: fx.collegeId, studentId: eceStudentId, examSessionId: sessionId }).lean();
    expect(before?.status).toBe('initializing');
    const accountBefore = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: eceStudentId }).lean();
    await ExamRegistration.updateMany({ collegeId: fx.collegeId, studentId: eceStudentId, examSessionId: sessionId }, { $set: { zeroChargeAuthorized: true } });
    try {
      const recovered = await generateOrRecoverExamFeeInvoice(fx.collegeId, eceStudentId, pinned, 'regular', undefined, actor);
      expect(recovered.invoice.netPayable).toBe(before!.netPayable);
      expect(recovered.invoice.status).toBe('generated');
      const lines = await InvoiceLineItem.find({ collegeId: fx.collegeId, invoiceId: before!._id }).lean();
      expect(lines.reduce((sum, line) => sum + line.netAmount, 0)).toBe(before!.netPayable);
      const after = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: eceStudentId }).lean();
      expect(after!.balance).toBe(accountBefore!.balance);
    } finally {
      await ExamRegistration.updateMany({ collegeId: fx.collegeId, studentId: eceStudentId, examSessionId: sessionId }, { $unset: { zeroChargeAuthorized: '' } });
    }
  });

  it('retries a waiver after account posting without applying the concession twice', async () => {
    const pinned = await loadPinnedSessionPolicy(fx.collegeId, sessionId);
    await generateOrRecoverExamFeeInvoice(fx.collegeId, eceStudentId, pinned, 'regular', undefined, { userName: 'waiver-setup' });
    const input = { examSessionId: sessionId, studentId: eceStudentId, waiverAmount: 100, reason: 'Crash recovery regression' };
    const actor = { userName: 'waiver-recovery' };
    const before = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: eceStudentId }).lean();
    const original = Invoice.updateOne.bind(Invoice);
    const fault = vi.spyOn(Invoice, 'updateOne').mockImplementation(((filter: any, ...args: any[]) => {
      if (filter['metadata.pendingExamWaiver.key']) throw new Error('injected after waiver account posting');
      return (original as any)(filter, ...args);
    }) as any);
    try {
      await expect(applySessionFeeWaiver(fx.collegeId, input, actor)).rejects.toThrow('injected after waiver');
    } finally { fault.mockRestore(); }
    await applySessionFeeWaiver(fx.collegeId, input, actor);
    const after = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: eceStudentId }).lean();
    expect(after!.totalWaived - before!.totalWaived).toBe(100);
    expect(before!.balance - after!.balance).toBe(100);
    const invoice = await Invoice.findOne({ collegeId: fx.collegeId, studentId: eceStudentId, examSessionId: sessionId }).lean();
    expect(invoice!.metadata?.pendingExamWaiver).toBeUndefined();
    expect(invoice!.status).not.toBe('initializing');
  });

  it('rejects unapproved condonation invoice and settles waivers on zero-net-debit invoices cleanly', async () => {
    const pinned = await loadPinnedSessionPolicy(fx.collegeId, sessionId);
    // 1. Unapproved condonation cannot generate an invoice
    await expect(
      generateOrRecoverExamFeeInvoice(fx.collegeId, eceStudentId, pinned, 'condonation', undefined, { userName: 'cond-unapproved' }),
    ).rejects.toThrow('no approved condonation request');

    // 2. Zero-net-debit invoice (no prior StudentFeeAccount) + subsequent waiver reduction succeeds cleanly
    const sZero = await createTestStudent(fx.collegeId, {
      branchId: String(fx.cseBranch._id),
      programmeId: String(fx.btech._id),
      batchId: String(fx.batch._id),
    });
    const zeroStudentId = String(sZero.student._id);
    await Student.updateOne({ _id: zeroStudentId }, { $set: { regulationId: fx.regulation._id } });
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      examSessionId: sessionId,
      semesterId: fx.sem1._id,
      studentId: zeroStudentId,
      courseOfferingId: off1Id,
      courseId: course1Id,
      examType: 'regular',
      attemptNumber: 1,
      isBacklogAttempt: false,
      status: 'registered',
      eligibilityStatus: 'eligible',
      zeroChargeAuthorized: true,
    });
    const zeroGen = await generateOrRecoverExamFeeInvoice(fx.collegeId, zeroStudentId, pinned, 'regular', undefined, { userName: 'zero-setup' });
    expect(zeroGen.invoice.status).toBe('paid');
    expect(await StudentFeeAccount.exists({ collegeId: fx.collegeId, studentId: zeroStudentId })).toBeNull();

    const reduced = await applySessionFeeWaiver(fx.collegeId, {
      examSessionId: sessionId,
      studentId: zeroStudentId,
      waiverAmount: 200,
      reason: 'Reduce full exemption to partial ₹200 waiver',
    }, { userName: 'zero-reduce' });
    const reducedInv = await Invoice.findById(reduced.invoiceId).lean();
    expect(reducedInv?.status).toBe('generated');
    expect(reducedInv?.netPayable).toBe(800);
    const createdAcct = await StudentFeeAccount.findOne({ collegeId: fx.collegeId, studentId: zeroStudentId }).lean();
    expect(createdAcct).not.toBeNull();
    expect(reducedInv?.metadata?.pendingExamWaiver).toBeUndefined();
  });

});
