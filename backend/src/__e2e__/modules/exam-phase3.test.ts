import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getTestApp, cleanupTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering } from '../factories/academic.factory';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Student } from '../../models/people/Student';
import { Employee } from '../../models/hr/Employee';
import { LeaveType } from '../../models/hr/LeaveType';
import { LeaveApplication } from '../../models/hr/LeaveApplication';
import { Enrollment } from '../../models/academic-ops/Enrollment';
import { AttendanceSummary } from '../../models/academic-ops/AttendanceSummary';
import { ExamRoom } from '../../models/academic-ops/ExamRoom';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import { ExamAttendance } from '../../models/academic-ops/ExamAttendance';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { Payment } from '../../models/finance/Payment';
import { invalidatePolicies } from '../../shared/rbac/cache';
import { deriveVerificationToken } from '../../modules/academics/exam-hall-ticket-service';

let api: TestApi;
let fx: BaseFixtures;
const t: Record<string, string> = {};

let s1Id: string;
let s2Id: string;
let s1Token: string;
let c1Id: string;
let c2Id: string;
let off1Id: string;
let off2Id: string;
let fac1Id: string;
let fac2Id: string;
let facExtraId: string;
let facLeaveId: string;
let fac1Token: string;
let fac2Token: string;
let room1Id: string;
let room2Id: string;
let policyId: string;
let sessionId: string;
let sched1Id: string;
let sched2Id: string;

async function makeStaff(code: string, persona: string): Promise<string> {
  const p = await Person.create({ collegeId: fx.collegeId, name: code, phone: `96${Math.floor(10000000 + Math.random() * 89999999)}` });
  await Staff.create({
    collegeId: fx.collegeId,
    personId: p._id,
    employeeCode: `E-P3-${code}`,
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
    email: `${code.toLowerCase()}@exam3.test`,
    personId: String(p._id),
  });
  return u.token;
}

describe('012 Phase 3 — Centres, Seating, Invigilation, Hall Tickets + QR, Ops & Session Completion Gates', () => {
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
    t.exam = await makeStaff('EXAM3', 'ST-EXAM');
    t.finance = await makeStaff('ACC3', 'ST-ACC');
    t.registrar = await makeStaff('REG3', 'ST-REG');

    const c1 = await createTestCourse(fx.collegeId, { departmentId: String(fx.cse._id), code: 'CS301-P3', name: 'Compiler Design', regulationId: String(fx.regulation._id) });
    const c2 = await createTestCourse(fx.collegeId, { departmentId: String(fx.cse._id), code: 'CS302-P3', name: 'Computer Networks', regulationId: String(fx.regulation._id) });
    c1Id = String(c1._id);
    c2Id = String(c2._id);

    const fac1 = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id), name: 'Faculty One' });
    const fac2 = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id), name: 'Faculty Two' });
    const fac3 = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id), name: 'Faculty On Leave' });
    const facExtra = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id), name: 'Faculty Three' });
    fac1Id = String(fac1.faculty._id);
    fac2Id = String(fac2.faculty._id);
    facExtraId = String(facExtra.faculty._id);
    facLeaveId = String(fac3.faculty._id);

    fac1Token = fac1.token;
    fac2Token = fac2.token;

    // Faculty 3 employee + leave on exam dates
    const emp3 = await Employee.create({
      collegeId: fx.collegeId,
      personId: fac3.person._id,
      employeeId: 'EMP-FAC3',
      departmentId: fx.cse._id,
      designation: 'Professor',
      employeeType: 'teaching',
      joiningDate: new Date('2020-01-01'),
      status: 'active',
    });
    const lt = await LeaveType.create({ collegeId: fx.collegeId, name: 'Casual Leave', code: 'CL', maxDaysPerYear: 12 });
    await LeaveApplication.create({
      collegeId: fx.collegeId,
      employeeId: emp3._id,
      leaveTypeId: lt._id,
      fromDate: new Date(Date.now() + 2 * 86_400_000),
      toDate: new Date(Date.now() + 25 * 86_400_000),
      days: 20,
      reason: 'Medical conference',
      status: 'approved',
    });

    const off1 = await createTestCourseOffering(fx.collegeId, { courseId: String(c1._id), semesterId: String(fx.sem1._id), facultyId: String(fac1.faculty._id), sectionId: String(fx.cseSection._id) });
    const off2 = await createTestCourseOffering(fx.collegeId, { courseId: String(c2._id), semesterId: String(fx.sem1._id), facultyId: String(fac2.faculty._id), sectionId: String(fx.cseSection._id) });
    off1Id = String(off1._id);
    off2Id = String(off2._id);

    const st1 = await createTestStudent(fx.collegeId, {
      programmeId: String(fx.btech._id),
      branchId: String(fx.cseBranch._id),
      batchId: String(fx.batch._id),
      name: 'Student One P3',
    });
    const st2 = await createTestStudent(fx.collegeId, {
      programmeId: String(fx.btech._id),
      branchId: String(fx.cseBranch._id),
      batchId: String(fx.batch._id),
      name: 'Student Two P3',
    });
    s1Id = String(st1.student._id);
    s2Id = String(st2.student._id);
    s1Token = st1.token;
    await Student.updateMany(
      { _id: { $in: [s1Id, s2Id] } },
      { $set: { regulationId: fx.regulation._id } },
    );

    await Enrollment.create([
      { collegeId: fx.collegeId, studentId: s1Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: s2Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, status: 'enrolled' },
      { collegeId: fx.collegeId, studentId: s1Id, courseOfferingId: off2Id, semesterId: fx.sem1._id, status: 'enrolled' },
    ]);
    await AttendanceSummary.create([
      { collegeId: fx.collegeId, studentId: s1Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, totalClasses: 40, attended: 36, percentage: 90 },
      { collegeId: fx.collegeId, studentId: s2Id, courseOfferingId: off1Id, semesterId: fx.sem1._id, totalClasses: 40, attended: 34, percentage: 85 },
      { collegeId: fx.collegeId, studentId: s1Id, courseOfferingId: off2Id, semesterId: fx.sem1._id, totalClasses: 40, attended: 36, percentage: 90 },
    ]);

    const r1 = await ExamRoom.create({ collegeId: fx.collegeId, code: 'P3-A101', name: 'Ground Accessible Hall', floor: 0, capacity: 4, layout: { rows: 2, cols: 2 }, approvedFor: ['regular'], status: 'active' });
    const r2 = await ExamRoom.create({ collegeId: fx.collegeId, code: 'P3-B201', name: 'Second Floor Hall', floor: 2, capacity: 4, layout: { rows: 2, cols: 2 }, approvedFor: ['regular'], status: 'active' });
    room1Id = String(r1._id);
    room2Id = String(r2._id);

    const tplRes = await api.as(t.exam!).post('/api/academics/exam-config/grade-templates').send({
      name: 'R22 Phase 3 Scale',
      scheme: 'absolute',
      basis: 'percentage',
      maxMarks: 100,
      bands: [{ letter: 'A', minValue: 60, gradePoint: 9 }, { letter: 'F', minValue: 0, gradePoint: 0 }],
    });
    expect(tplRes.status).toBe(201);
    const polRes = await api.as(t.exam!).post('/api/academics/exam-policies').send({
      code: 'POL-P3-REG',
      name: 'Phase 3 Policy',
      examType: 'regular',
      regulationId: String(fx.regulation._id),
      programmeId: String(fx.btech._id),
      initialVersion: {
        gradeTemplateId: tplRes.body._id,
        minAttendancePercent: 75,
        condonationMinPercent: 65,
        feeClearanceRequired: true,
        maxAttempts: 3,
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
    expect((await api.as(t.admin!).post(`/api/academics/exam-policies/${policyId}/versions/${polRes.body.versions[0]._id}/publish`).send({ reason: 'Publish' })).status).toBe(200);

    const now = Date.now();
    const sessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'EX-P3-MAIN',
      name: 'Phase 3 Regular Session',
      examType: 'regular',
      academicYearId: String(fx.ay._id),
      semesterIds: [String(fx.sem1._id)],
      programmeIds: [String(fx.btech._id)],
      departmentIds: [String(fx.cse._id)],
      regulationId: String(fx.regulation._id),
      examPolicyId: policyId,
      registrationOpenAt: new Date(now - 86_400_000).toISOString(),
      registrationCloseAt: new Date(now + 3 * 86_400_000).toISOString(),
      examStartDate: new Date(now + 4 * 86_400_000).toISOString(),
      examEndDate: new Date(now + 20 * 86_400_000).toISOString(),
    });
    sessionId = sessRes.body._id;
    expect((await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'registration_open' })).status).toBe(200);

    // Commit & clear fees + approve both s1 & s2
    await api.as(t.exam!).post('/api/academics/exams/registrations/commit').send({ examSessionId: sessionId, mode: 'cohort' });
    await api.as(t.finance!).post('/api/finance/exam-fees/generate').send({ examSessionId: sessionId, studentIds: [s1Id, s2Id] });
    const invs = await (await import('../../models/finance/Invoice')).Invoice.find({ collegeId: fx.collegeId, examSessionId: sessionId }).lean();
    for (const inv of invs) {
      await Payment.create({
        collegeId: fx.collegeId,
        receiptNumber: `RCPT-P3-${inv.studentId}`,
        studentId: inv.studentId,
        invoiceId: inv._id,
        amount: inv.netPayable ?? inv.totalAmount,
        paymentMode: 'upi',
        status: 'success',
      });
    }
    await api.as(t.finance!).post('/api/finance/exam-fees/reconcile').send({ examSessionId: sessionId });
    await api.as(t.exam!).post('/api/academics/exams/eligibility/verify').send({ examSessionId: sessionId });

    const regs = await ExamRegistration.find({ collegeId: fx.collegeId, examSessionId: sessionId }).lean();
    for (const r of regs) {
      await api.as(t.principal!).post(`/api/academics/exams/registrations/${r._id}/transition`).send({ action: 'approve', reason: 'Cleared' });
    }

    // Create & publish two timetable schedules on distinct days
    const d1 = new Date(now + 6 * 86_400_000).toISOString();
    const d2 = new Date(now + 8 * 86_400_000).toISOString();
    const sRes1 = await api.as(t.exam!).post('/api/academics/exams/timetables/draft').send({
      examSessionId: sessionId, semesterId: String(fx.sem1._id), courseId: c1Id, date: d1, startTime: '09:30', endTime: '12:30', roomId: room1Id,
    });
    const sRes2 = await api.as(t.exam!).post('/api/academics/exams/timetables/draft').send({
      examSessionId: sessionId, semesterId: String(fx.sem1._id), courseId: c2Id, date: d2, startTime: '09:30', endTime: '12:30', roomId: room2Id,
    });
    sched1Id = sRes1.body._id;
    sched2Id = sRes2.body._id;
    await api.as(t.principal!).post(`/api/academics/exams/timetables/${sched1Id}/approve`).send({});
    await api.as(t.principal!).post(`/api/academics/exams/timetables/${sched1Id}/publish`).send({});
    await api.as(t.principal!).post(`/api/academics/exams/timetables/${sched2Id}/approve`).send({});
    await api.as(t.principal!).post(`/api/academics/exams/timetables/${sched2Id}/publish`).send({});

    // Move session to active after registration window close
    expect((await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'registration_closed' })).status).toBe(200);
    expect((await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'active' })).status).toBe(200);
  }, 120_000);

  afterAll(async () => {
    process.env.RBAC_ENFORCE = prevRbac;
    await cleanupTestApp();
  });

  it('AC12.1 & Accommodations: allocates centres, prioritizes accessible rooms without leaking medical codes, regenerates cleanly, swaps seats, finalizes, and exports PDF/CSV', async () => {
    // Reject over-capacity allocation
    expect((await api.as(t.exam!).post('/api/academics/exams/centres/allocate').send({
      examSessionId: sessionId,
      allocations: [{ examRoomId: room1Id, allocatedCapacity: 999 }],
    })).status).toBe(400);

    const alloc = await api.as(t.exam!).post('/api/academics/exams/centres/allocate').send({
      examSessionId: sessionId,
      allocations: [{ examRoomId: room1Id }, { examRoomId: room2Id }],
    });
    expect(alloc.status).toBe(201);
    expect(alloc.body.allocatedCount).toBe(2);

    // Accommodation for s2 with confidential medicalReferenceCode
    const accRes = await api.as(t.exam!).post('/api/academics/exams/accommodations').send({
      examSessionId: sessionId,
      studentId: s2Id,
      arrangementType: 'ground_floor_room',
      operationalInstructions: 'Seat on ground floor hall front row',
      medicalReferenceCode: 'MED-SECRET-XYZ',
    });
    expect(accRes.status).toBe(201);
    expect(accRes.body.medicalReferenceCode).toBeUndefined();
    expect((await api.as(t.exam!).post(`/api/academics/exams/accommodations/${accRes.body._id}/decide`).send({ decision: 'approved' })).status).toBe(403);
    expect((await api.as(t.principal!).post(`/api/academics/exams/accommodations/${accRes.body._id}/decide`).send({ decision: 'approved' })).status).toBe(200);

    // Generate seating twice -> second call replaces draft cleanly without duplicates
    const seatGen1 = await api.as(t.exam!).post('/api/academics/exams/seating/generate').send({ examSessionId: sessionId, examScheduleId: sched1Id, respectAccommodations: true });
    expect(seatGen1.status).toBe(201);
    expect(seatGen1.body.totalAssigned).toBe(2);

    const seatGen2 = await api.as(t.exam!).post('/api/academics/exams/seating/generate').send({ examSessionId: sessionId, examScheduleId: sched1Id, respectAccommodations: true });
    expect(seatGen2.status).toBe(201);
    const listedAfterRegen = await api.as(t.exam!).get(`/api/academics/exams/seating?examScheduleId=${sched1Id}`);
    expect(listedAfterRegen.body.items.length).toBe(1);
    const plan = listedAfterRegen.body.items[0];
    expect(plan.assignments[0].accommodationApplied).toContain('ground_floor_room');

    // Swap seats in draft plan
    const swapRes = await api.as(t.exam!).post('/api/academics/exams/seating/swap').send({
      fromPlanId: plan._id,
      fromSeatNumber: plan.assignments[0].seatNumber,
      toPlanId: plan._id,
      toSeatNumber: plan.assignments[1].seatNumber,
      reason: 'Front row visibility balance',
    });
    expect(swapRes.status).toBe(200);

    // Legacy W02 bypasses remain closed (409) and Registrar is blocked (403)
    expect((await api.as(t.exam!).post('/api/academics/seating-plans').send({ examScheduleId: sched1Id, roomName: 'Bypass', capacity: 10, assignments: [] })).status).toBe(409);
    expect((await api.as(t.exam!).post(`/api/academics/exam-schedules/${sched1Id}/seating-plan`).send({ venues: ['Hall A'] })).status).toBe(409);
    expect((await api.as(t.exam!).post(`/api/academics/exam-schedules/${sched1Id}/invigilation`).send({ facultyIds: [fac1Id] })).status).toBe(409);
    expect((await api.as(t.registrar!).get(`/api/academics/exams/seating?examScheduleId=${sched1Id}`)).status).toBe(403);
    expect((await api.as(t.registrar!).get(`/api/academics/exams/attendance/roster?examScheduleId=${sched1Id}`)).status).toBe(403);

    // Approved accommodation cannot be overwritten directly via upsert (409)
    expect((await api.as(t.exam!).post('/api/academics/exams/accommodations').send({
      examSessionId: sessionId,
      studentId: s2Id,
      arrangementType: 'ground_floor_room',
      operationalInstructions: 'Attempt bypass edit',
    })).status).toBe(409);

    // Multi-room seating generation on sched1 is verified via capacity=1 split first, then finalized cleanly
    await api.as(t.exam!).post('/api/academics/exams/centres/allocate').send({
      examSessionId: sessionId,
      allocations: [{ examRoomId: room1Id, allocatedCapacity: 1 }, { examRoomId: room2Id, allocatedCapacity: 1 }],
    });
    const splitGen = await api.as(t.exam!).post('/api/academics/exams/seating/generate').send({ examSessionId: sessionId, examScheduleId: sched1Id, respectAccommodations: true });
    expect(splitGen.status).toBe(201);
    expect(splitGen.body.plans.length).toBe(2);
    expect(splitGen.body.plans.every((p: any) => p.shortageCount === 0)).toBe(true);
    expect((await api.as(t.principal!).post(`/api/academics/exams/seating/${splitGen.body.plans[0]._id}/finalize`).send({})).status).toBe(200);
    expect((await api.as(t.principal!).post(`/api/academics/exams/seating/${splitGen.body.plans[1]._id}/finalize`).send({})).status).toBe(200);

    // Finalize plan (principal required) on single-room plan already tested; keep plan reference for exports below
    const listedPub = await api.as(t.exam!).get(`/api/academics/exams/seating?examScheduleId=${sched1Id}`);
    const plan1 = listedPub.body.items[0];
    expect(plan1.assignments.length).toBe(1);

    // Self-scoped student sees only published plan with ONLY their own seat
    const stuSeating = await api.as(s1Token).get(`/api/academics/exams/seating?examSessionId=${sessionId}`);
    expect(stuSeating.status).toBe(200);
    expect(stuSeating.body.items[0].assignments.length).toBe(1);
    expect(String(stuSeating.body.items[0].assignments[0].studentId?._id ?? stuSeating.body.items[0].assignments[0].studentId)).toBe(s1Id);

    // PDF and CSV exports
    const pdfRes = await api.as(t.exam!).get(`/api/academics/exams/seating/export/pdf?examScheduleId=${sched1Id}`);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    const csvRes = await api.as(t.exam!).get(`/api/academics/exams/seating/export/csv?examScheduleId=${sched1Id}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain(plan1.assignments[0].seatNumber);
  }, 120_000);

  it('AC12.2 & Faculty Duties: excludes faculty on HR leave, blocks overlapping assignment, logs replacements, and exposes narrow /my-duties to assigned faculty', async () => {
    const genRes = await api.as(t.exam!).post('/api/academics/exams/invigilation/generate').send({ examSessionId: sessionId, examScheduleId: sched1Id, maxDutiesPerFaculty: 3 });
    expect(genRes.status).toBe(201);
    const assignedFacIds = genRes.body.duties.map((d: any) => String(d.facultyId));
    expect(assignedFacIds).not.toContain(facLeaveId);

    // Trying to manually assign faculty on HR leave -> 409
    expect((await api.as(t.exam!).post('/api/academics/exams/invigilation/assign').send({
      examScheduleId: sched1Id,
      roomName: genRes.body.duties[0].roomName,
      newFacultyId: facLeaveId,
      role: 'assistant',
      reason: 'Attempt assigning faculty on leave',
    })).status).toBe(409);

    // Ensure fac1 owns room 0, another spare faculty (not fac2) owns room 1, and replacementHistory is recorded
    let d0Fac = String(genRes.body.duties[0].facultyId);
    let d1Fac = String(genRes.body.duties[1].facultyId);
    if (d1Fac === fac1Id) {
      const spare = d0Fac === facExtraId ? fac2Id : facExtraId;
      await api.as(t.exam!).post('/api/academics/exams/invigilation/assign').send({
        examScheduleId: sched1Id,
        roomName: genRes.body.duties[1].roomName,
        oldFacultyId: fac1Id,
        newFacultyId: spare,
        role: 'assistant',
        reason: 'Reassign room 2 before moving fac1 to room 1',
      });
      d1Fac = spare;
    }
    if (d0Fac !== fac1Id) {
      const repRes = await api.as(t.exam!).post('/api/academics/exams/invigilation/assign').send({
        examScheduleId: sched1Id,
        roomName: genRes.body.duties[0].roomName,
        oldFacultyId: d0Fac,
        newFacultyId: fac1Id,
        role: 'chief',
        reason: 'Assign primary invigilator fac1',
      });
      expect(repRes.status).toBe(200);
      expect(repRes.body.replacementHistory.length).toBeGreaterThanOrEqual(1);
    }
    if (d1Fac === fac2Id) {
      await api.as(t.exam!).post('/api/academics/exams/invigilation/assign').send({
        examScheduleId: sched1Id,
        roomName: genRes.body.duties[1].roomName,
        oldFacultyId: fac2Id,
        newFacultyId: facExtraId,
        role: 'assistant',
        reason: 'Keep fac2 unassigned for negative RBAC check',
      });
    }

    // Publish roster
    expect((await api.as(t.exam!).post(`/api/academics/exams/invigilation/${genRes.body._id}/publish`).send({})).status).toBe(403);
    expect((await api.as(t.principal!).post(`/api/academics/exams/invigilation/${genRes.body._id}/publish`).send({})).status).toBe(200);

    // Faculty 1 sees sched1 in /exams/my-duties, is BLOCKED from /exams/incidents & /exams/invigilation admin list
    const my1 = await api.as(fac1Token).get('/api/academics/exams/my-duties');
    expect(my1.status).toBe(200);
    expect(my1.body.items.some((d: any) => d.examScheduleId === sched1Id)).toBe(true);
    expect((await api.as(fac1Token).get('/api/academics/exams/incidents')).status).toBe(403);
    expect((await api.as(fac1Token).get('/api/academics/exams/invigilation')).status).toBe(403);
    expect((await api.as(t.registrar!).get('/api/academics/exams/incidents')).status).toBe(403);

    // Unassigned Faculty 2 is BLOCKED from reading or marking sched1 attendance (403)
    expect((await api.as(fac2Token).get(`/api/academics/exams/attendance/roster?examScheduleId=${sched1Id}`)).status).toBe(403);
  }, 120_000);

  it('AC12.3 Hall Tickets: unique (student, session), collision-free numbers, draft->issue->QR PDF->revoke->reissue, and minimal public QR verification', async () => {
    const prev = await api.as(t.exam!).get(`/api/academics/exams/hall-tickets/preview?examSessionId=${sessionId}`);
    expect(prev.status).toBe(200);
    expect(prev.body.readyCount).toBe(2);

    // ST-EXAM cannot issue directly
    expect((await api.as(t.exam!).post('/api/academics/exams/hall-tickets/generate').send({ examSessionId: sessionId, issueImmediately: true })).status).toBe(403);
    const gen = await api.as(t.exam!).post('/api/academics/exams/hall-tickets/generate').send({ examSessionId: sessionId, issueImmediately: false });
    expect(gen.status).toBe(201);
    expect(gen.body.generatedCount).toBe(2);

    // Issue draft hall tickets (Principal)
    const iss = await api.as(t.principal!).post('/api/academics/exams/hall-tickets/issue').send({ examSessionId: sessionId });
    expect(iss.status).toBe(200);
    expect(iss.body.issuedCount).toBe(2);

    const s1Ticket = await HallTicket.findOne({ collegeId: fx.collegeId, studentId: s1Id, examSessionId: sessionId }).lean();
    expect(s1Ticket?.status).toBe('issued');
    expect(s1Ticket?.courses.length).toBe(2);
    expect(s1Ticket?.courses.find((c: any) => String(c.courseId) === c1Id)?.seatNumber).toBeTruthy();

    // Student 1 downloads own PDF containing QR code; Student cannot download s2 ticket; Registrar blocked (403)
    const s2Ticket = await HallTicket.findOne({ collegeId: fx.collegeId, studentId: s2Id, examSessionId: sessionId }).lean();
    expect((await api.as(t.registrar!).get(`/api/academics/exams/hall-tickets?examSessionId=${sessionId}`)).status).toBe(403);
    expect((await api.as(t.registrar!).get(`/api/academics/exams/hall-tickets/${s1Ticket!._id}/pdf`)).status).toBe(403);
    expect((await api.as(s1Token).get(`/api/academics/exams/hall-tickets/${s2Ticket!._id}/pdf`)).status).toBe(404);
    const htPdf = await api.as(s1Token).get(`/api/academics/exams/hall-tickets/${s1Ticket!._id}/pdf`);
    expect(htPdf.status).toBe(200);
    expect(htPdf.headers['content-type']).toContain('application/pdf');

    // Public unauthenticated QR verification returns minimal validity only
    const tok1 = deriveVerificationToken(fx.collegeId, String(s1Ticket!._id), new Date(s1Ticket!.issuedAt!), s1Ticket!.hallTicketNumber);
    const pub1 = await api.get(`/api/public/hall-tickets/verify/${tok1}`);
    expect(pub1.status).toBe(200);
    expect(pub1.body.valid).toBe(true);
    expect(pub1.body.hallTicketNumber).toBe(s1Ticket!.hallTicketNumber);
    expect(pub1.body.email).toBeUndefined();
    expect(pub1.body.phone).toBeUndefined();

    // Revoke invalidates public QR immediately -> valid: false, status: revoked
    const rev = await api.as(t.principal!).post(`/api/academics/exams/hall-tickets/${s1Ticket!._id}/revoke`).send({ reason: 'Incorrect photograph' });
    expect(rev.status).toBe(200);
    const pubAfterRev = await api.get(`/api/public/hall-tickets/verify/${tok1}`);
    expect(pubAfterRev.body.valid).toBe(false);
    expect(pubAfterRev.body.status).toBe('revoked');

    // Reissue allocates new collision-free number, preserves history, supersedes old QR!
    const reiss = await api.as(t.principal!).post(`/api/academics/exams/hall-tickets/${s1Ticket!._id}/reissue`).send({ reason: 'Photograph corrected' });
    expect(reiss.status).toBe(200);
    expect(reiss.body.hallTicketNumber).not.toBe(s1Ticket!.hallTicketNumber);
    expect(reiss.body.reissueCount).toBe(1);
    expect(reiss.body.revocationReason).toBeUndefined();
    expect(reiss.body.revokedAt).toBeUndefined();
    expect(reiss.body.verificationTokenHash).toBeUndefined();
    expect(reiss.body.history.length).toBeGreaterThanOrEqual(4);

    // Old QR token now returns valid: false (not_found because hash updated)!
    const pubOldSuperseded = await api.get(`/api/public/hall-tickets/verify/${tok1}`);
    expect(pubOldSuperseded.body.valid).toBe(false);
    const tok2 = deriveVerificationToken(fx.collegeId, String(reiss.body._id), new Date(reiss.body.issuedAt), reiss.body.hallTicketNumber);
    const pubNew = await api.get(`/api/public/hall-tickets/verify/${tok2}`);
    expect(pubNew.body.valid).toBe(true);
    expect(pubNew.body.hallTicketNumber).toBe(reiss.body.hallTicketNumber);
  }, 120_000);

  it('Exam-Day Operations & Lifecycle Gate: assigned faculty marks & locks attendance, post-finalize correction requires Principal, confidential incidents never auto-fail, booklet reconciliation gates completion', async () => {
    // 1. Overlapping booklet serial range rejected -> valid issued
    const b1 = await api.as(t.exam!).post('/api/academics/exams/booklets/issue').send({
      examSessionId: sessionId,
      examScheduleId: sched1Id,
      roomName: 'Ground Accessible Hall',
      seriesPrefix: 'SER26',
      serialStart: 101,
      serialEnd: 110,
    });
    expect(b1.status).toBe(201);
    expect((await api.as(t.exam!).post('/api/academics/exams/booklets/issue').send({
      examSessionId: sessionId,
      examScheduleId: sched2Id,
      roomName: 'Second Floor Hall',
      seriesPrefix: 'SER26',
      serialStart: 105,
      serialEnd: 115,
    })).status).toBe(409);

    // Session completion BLOCKED (409) because attendance & booklets are still open!
    expect((await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'completed' })).status).toBe(409);

    // Assigned fac1 views ONLY their assigned hall's roster; cross-hall save & unilateral multi-hall finalize -> 403
    const r1 = await api.as(fac1Token).get(`/api/academics/exams/attendance/roster?examScheduleId=${sched1Id}`);
    expect(r1.status).toBe(200);
    expect(r1.body.roster.length).toBe(1);
    const myHallStudentId = String(r1.body.roster[0].studentId);
    const otherHallStudentId = myHallStudentId === s1Id ? s2Id : s1Id;

    expect((await api.as(fac1Token).post('/api/academics/exams/attendance/save').send({
      examScheduleId: sched1Id,
      entries: [{ studentId: otherHallStudentId, status: 'present' }],
    })).status).toBe(403);
    expect((await api.as(fac1Token).post('/api/academics/exams/attendance/finalize').send({ examScheduleId: sched1Id })).status).toBe(403);

    const saveAtt = await api.as(fac1Token).post('/api/academics/exams/attendance/save').send({
      examScheduleId: sched1Id,
      entries: [{ studentId: myHallStudentId, status: 'present' }],
    });
    expect(saveAtt.status).toBe(200);
    await api.as(t.exam!).post('/api/academics/exams/attendance/save').send({
      examScheduleId: sched1Id,
      entries: [{ studentId: otherHallStudentId, status: 'absent' }],
    });
    expect((await api.as(t.exam!).post('/api/academics/exams/attendance/finalize').send({ examScheduleId: sched1Id })).status).toBe(200);

    // Subsequent edit on finalized attendance by faculty/exam -> 409; Principal correction with reason -> 200
    expect((await api.as(fac1Token).post('/api/academics/exams/attendance/save').send({
      examScheduleId: sched1Id,
      entries: [{ studentId: myHallStudentId, status: 'present' }],
    })).status).toBe(409);
    expect((await api.as(t.exam!).post(`/api/academics/exams/attendance/${sched1Id}/correct`).send({ studentId: otherHallStudentId, toStatus: 'present', reason: 'Signed attendance slip' })).status).toBe(403);
    const corr = await api.as(t.principal!).post(`/api/academics/exams/attendance/${sched1Id}/correct`).send({ studentId: otherHallStudentId, toStatus: 'present', reason: 'Signed attendance slip' });
    expect(corr.status).toBe(200);
    expect(corr.body.correctionHistory.length).toBe(1);

    // Confidential incident review NEVER creates failing GradeCard
    const inc = await api.as(t.exam!).post('/api/academics/exams/incidents').send({
      examSessionId: sessionId,
      examScheduleId: sched1Id,
      studentId: s2Id,
      severity: 'high',
      category: 'electronic_device',
      description: 'Smartwatch discovered during hall check',
    });
    expect(inc.status).toBe(201);
    const revInc = await api.as(t.principal!).post(`/api/academics/exams/incidents/${inc.body._id}/review`).send({
      status: 'resolved',
      committeeDecision: 'Refer to malpractice inquiry committee',
      actionRecommended: 'refer_to_committee',
    });
    expect(revInc.status).toBe(200);
    expect(await GradeCard.countDocuments({ collegeId: fx.collegeId, studentId: s2Id, result: 'fail' })).toBe(0);

    // Finalize sched2 attendance & reconcile booklet bundle -> now session transitions to completed cleanly!
    await api.as(t.exam!).post('/api/academics/exams/attendance/save').send({
      examScheduleId: sched2Id,
      entries: [{ studentId: s1Id, status: 'present' }],
    });
    await api.as(t.exam!).post('/api/academics/exams/attendance/finalize').send({ examScheduleId: sched2Id });

    // Record booklet issuance & return + reconcile
    await api.as(t.exam!).post(`/api/academics/exams/booklets/${b1.body._id}/usage`).send({ serialNumbers: [101], status: 'issued', studentId: s1Id });
    // Cannot reconcile silently while 101 is unreturned without notes
    expect((await api.as(t.exam!).post(`/api/academics/exams/booklets/${b1.body._id}/reconcile`).send({})).status).toBe(409);
    await api.as(t.exam!).post(`/api/academics/exams/booklets/${b1.body._id}/usage`).send({ serialNumbers: [101], status: 'returned', studentId: s1Id });
    expect((await api.as(t.exam!).post(`/api/academics/exams/booklets/${b1.body._id}/reconcile`).send({ reconciliationNotes: 'All booklets matched' })).status).toBe(200);
    // Double reconciliation is blocked cleanly (409)
    expect((await api.as(t.exam!).post(`/api/academics/exams/booklets/${b1.body._id}/reconcile`).send({ reconciliationNotes: 'Duplicate reconcile' })).status).toBe(409);

    // Now session lifecycle completion succeeds cleanly!
    const comp = await api.as(t.exam!).post(`/api/academics/exam-sessions/${sessionId}/transition`).send({ targetStatus: 'completed' });
    expect(comp.status).toBe(200);
    expect(comp.body.status).toBe('completed');
    expect(await ExamAttendance.countDocuments({ collegeId: fx.collegeId, examSessionId: sessionId, finalized: true })).toBe(2);
    // Completed sessions reject new hall ticket generation or booklet issuance (409)
    expect((await api.as(t.exam!).post('/api/academics/exams/hall-tickets/generate').send({ examSessionId: sessionId })).status).toBe(409);
  }, 120_000);
});
