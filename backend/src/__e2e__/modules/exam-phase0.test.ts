import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getTestApp, cleanupTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering, createTestEnrollment } from '../factories/academic.factory';
import { College } from '../../models/College';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Faculty } from '../../models/people/Faculty';
import { SemesterResult } from '../../models/academic-ops/SemesterResult';
import { GradeCard } from '../../models/academic-ops/GradeCard';
import { HallTicket } from '../../models/academic-ops/HallTicket';
import { Backlog } from '../../models/academic-ops/Backlog';
import { ExternalMark } from '../../models/academic-ops/ExternalMark';
import { RevaluationRequest } from '../../models/academic-ops/RevaluationRequest';
import { AttendanceRecord } from '../../models/academic-ops/AttendanceRecord';
import { Submission } from '../../models/academic-ops/Submission';
import { QuizAttempt } from '../../models/academic-ops/QuizAttempt';
import { AuditLog } from '../../shared/audit';
import { InternalMark } from '../../models/academic-ops/InternalMark';
import { Types } from 'mongoose';
import { invalidatePolicies } from '../../shared/rbac/cache';

/**
 * 012 Phase 0 — examination safety, end to end over HTTP with RBAC enforced:
 * sub-domain enforcement and approval separation (S2), result visibility (S4),
 * official-result locks (S5) and the grading safety fixes reachable over HTTP (S6).
 */
let api: TestApi;
let fx: BaseFixtures;
const t: Record<string, string> = {};
let s1: string; let s2: string; let sEce: string; let s1Token: string; let parentToken: string;
let course: any; let course2: any;
let backlog2: any; let rev1: any; let rev2: any; let off2Id: string;
const assessmentId = new Types.ObjectId(); const sessionId = new Types.ObjectId();
const assignmentId = new Types.ObjectId(); const quizId = new Types.ObjectId();
let res1: any; let res2: any; let card1: any; let card2: any; let htIssued: any; let htDraft: any;

const authorized = (status: number) => status !== 403;

async function staffUser(code: string, persona: string): Promise<string> {
  const person = await Person.create({ collegeId: fx.collegeId, name: code, phone: `97${Math.floor(Math.random() * 1e8)}` });
  await Staff.create({ collegeId: fx.collegeId, personId: person._id, employeeCode: `E-${code}`, designation: code, departmentId: fx.cse._id, staffType: 'administrative', status: 'active' });
  return (await createTestUser({ collegeId: fx.collegeId, role: 'staff', personaType: persona, name: code, email: `${code.toLowerCase()}@exam0.test`, personId: String(person._id) })).token;
}

beforeAll(async () => {
  process.env.E2E_TESTING = '1';
  api = createTestApi(await getTestApp());
  fx = await seedBase();
  t.admin = fx.admin.token;
  t.principal = fx.principal.token;
  t.exam = await staffUser('EXAM1', 'ST-EXAM');
  const adminPerson = await Person.create({ collegeId: fx.collegeId, name: 'Admin Person', phone: '9111100009' });
  t.adminP = (await createTestUser({ collegeId: fx.collegeId, role: 'admin', personaType: 'L-ADM', name: 'Admin P', email: 'adminp@exam0.test', personId: String(adminPerson._id) })).token;
  t.acopsAc = await staffUser('ACAC1', 'ST-ACOPS-AC');
  const fac = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
  t.faculty = fac.token;
  const hodPerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD One', phone: '9111100001' });
  await Faculty.create({ collegeId: fx.collegeId, personId: hodPerson._id, employeeCode: 'E-HOD1', designation: 'HOD', departmentId: fx.cse._id, contractType: 'regular', status: 'active' });
  t.hod = (await createTestUser({ collegeId: fx.collegeId, role: 'hod', personaType: 'F-HOD', personas: ['F-HOD', 'F-FAC'], name: 'HOD', email: 'hod@exam0.test', personId: String(hodPerson._id) })).token;

  const base = { branchId: String(fx.cseBranch._id), programmeId: String(fx.btech._id), batchId: String(fx.batch._id) };
  const st1 = await createTestStudent(fx.collegeId, base);
  const st2 = await createTestStudent(fx.collegeId, base);
  const stEce = await createTestStudent(fx.collegeId, { ...base, branchId: String(fx.eceBranch._id) });
  s1 = String(st1.student._id); s2 = String(st2.student._id); sEce = String(stEce.student._id); s1Token = st1.token;
  const parentPerson = await Person.create({ collegeId: fx.collegeId, name: 'Parent One', phone: '9111100088' });
  parentToken = (await createTestUser({ collegeId: fx.collegeId, role: 'parent', personaType: 'L-PAR', name: 'Parent One', email: 'parent@exam0.test', personId: String(parentPerson._id) })).token;

  course = await createTestCourse(fx.collegeId, { regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
  course2 = await createTestCourse(fx.collegeId, { regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
  const off2 = await createTestCourseOffering(fx.collegeId, { courseId: String(course2._id), semesterId: String(fx.sem2._id), sectionId: String(fx.cseSection._id), facultyId: String(fac.faculty._id) });
  off2Id = String(off2._id);
  await createTestEnrollment(fx.collegeId, { studentId: s1, courseOfferingId: off2Id, semesterId: String(fx.sem2._id) });

  const sr = { totalCreditsEarned: 4, totalCreditsRegistered: 4, backlogs: 0, result: 'pass' as const };
  res1 = await SemesterResult.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, sgpa: 8, cgpa: 8, ...sr, status: 'published', publishedAt: new Date() });
  res2 = await SemesterResult.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, sgpa: 6, cgpa: 7, ...sr, status: 'computed' });
  const gc = { internalMarks: 30, externalMarks: 50, totalMarks: 80, grade: 'A+', gradePoints: 9, credits: 4, result: 'pass' as const };
  card1 = await GradeCard.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, courseId: course._id, ...gc });
  card2 = await GradeCard.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, courseId: course2._id, ...gc });
  htIssued = await HallTicket.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, hallTicketNumber: 'HT-0001', examType: 'regular', courses: [], eligibilityStatus: 'eligible', status: 'issued' });
  htDraft = await HallTicket.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, hallTicketNumber: 'HT-0002', examType: 'regular', courses: [], eligibilityStatus: 'conditional', status: 'draft' });
  await Backlog.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, originalExamType: 'regular', attempts: 1 });
  backlog2 = await Backlog.create({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, originalExamType: 'regular', attempts: 1 });
  await InternalMark.create({ collegeId: fx.collegeId, assessmentId, studentId: s1, marksObtained: 18 });
  await InternalMark.create({ collegeId: fx.collegeId, assessmentId, studentId: s2, marksObtained: 11 });
  await InternalMark.create({ collegeId: fx.collegeId, assessmentId, studentId: sEce, marksObtained: 15 });
  await AttendanceRecord.create({ collegeId: fx.collegeId, sessionId, studentId: s1, status: 'present', markedBy: fac.person._id });
  await AttendanceRecord.create({ collegeId: fx.collegeId, sessionId, studentId: sEce, status: 'absent', markedBy: fac.person._id });
  await Submission.create({ collegeId: fx.collegeId, assignmentId, studentId: s1, submittedAt: new Date(), status: 'submitted' });
  await Submission.create({ collegeId: fx.collegeId, assignmentId, studentId: sEce, submittedAt: new Date(), status: 'submitted' });
  await QuizAttempt.create({ collegeId: fx.collegeId, quizId, studentId: s1, startedAt: new Date(), status: 'submitted', totalMarks: 9 });
  await QuizAttempt.create({ collegeId: fx.collegeId, quizId, studentId: sEce, startedAt: new Date(), status: 'submitted', totalMarks: 4 });
  await ExternalMark.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, examType: 'regular', maxMarks: 100, marksObtained: 61, result: 'pass' });
  await ExternalMark.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, examType: 'supplementary', maxMarks: 100, marksObtained: 72, result: 'pass' });
  await ExternalMark.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, examType: 'improvement', maxMarks: 100, marksObtained: 84, result: 'pass' });
  await ExternalMark.create({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, examType: 'regular', maxMarks: 100, marksObtained: 33, result: 'fail' });
  rev1 = await RevaluationRequest.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, examType: 'regular', originalMarks: 61, reason: 'Check totalling', status: 'submitted', submittedAt: new Date() });
  rev2 = await RevaluationRequest.create({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, examType: 'regular', originalMarks: 33, reason: 'Check totalling', status: 'submitted', submittedAt: new Date() });

  const other = await College.create({
    name: 'Other College', code: 'OTH-TEST', address: { line1: '2 Road', city: 'Hyderabad', state: 'Telangana', pincode: '500002' },
    contactEmail: 'admin@oth.test', contactPhone: '9000000002', subscription: { plan: 'premium', status: 'active' }, status: 'active',
  });
  t.otherAdmin = (await createTestUser({ collegeId: String(other._id), role: 'admin', personaType: 'L-ADM', name: 'Other Admin', email: 'admin@oth.test' })).token;

  await invalidatePolicies(fx.collegeId);
  process.env.RBAC_ENFORCE = 'true';
}, 300_000);

afterAll(async () => { process.env.RBAC_ENFORCE = 'false'; await cleanupTestApp(); });

const transition = (token: string, targetStatus: string, extra: Record<string, unknown> = {}) =>
  api.as(token).post('/api/academics/semester-results/transition').send({ semesterId: String(fx.sem2._id), targetStatus, ...extra });

describe('S2 — sub-domain enforcement and approval separation', () => {
  it('faculty cannot approve, publish or touch exam/curriculum records, but keep their own work', async () => {
    expect((await transition(t.faculty!, 'published')).status).toBe(403);
    expect((await transition(t.faculty!, 'approved')).status).toBe(403);
    expect((await transition(t.faculty!, 'board_review')).status).toBe(403);
    expect((await api.as(t.faculty!).post('/api/academics/results/publish').send({})).status).toBe(403);
    expect((await api.as(t.faculty!).post('/api/academics/exam-schedules').send({})).status).toBe(403);
    expect((await api.as(t.faculty!).post('/api/academics/curriculum').send({})).status).toBe(403);
    expect((await api.as(t.faculty!).post('/api/academics/grades/compute').send({})).status).toBe(403);
    for (const path of ['attendance-sessions', 'internal-assessments', 'internal-marks/bulk', 'lesson-plans', 'assignments', 'quizzes', 'course-feedback']) {
      const r = await api.as(t.faculty!).post(`/api/academics/${path}`).send({});
      expect(authorized(r.status), `faculty POST ${path} got ${r.status}`).toBe(true);
    }
    expect((await api.as(t.faculty!).get('/api/academics/grade-cards')).status).toBe(200);
  }, 300_000);

  it('ST-EXAM works on exams, evaluation and results but not on structure, timetables, OBE or approval', async () => {
    for (const path of ['curriculum', 'timetables', 'course-outcomes', 'regulations', 'attendance-sessions']) {
      expect((await api.as(t.exam!).post(`/api/academics/${path}`).send({})).status, `ST-EXAM POST ${path}`).toBe(403);
    }
    for (const path of ['exam-schedules', 'external-marks/bulk-enter', 'grades/compute', 'semester-results/compute']) {
      const r = await api.as(t.exam!).post(`/api/academics/${path}`).send({});
      expect(authorized(r.status), `ST-EXAM POST ${path} got ${r.status}`).toBe(true);
    }
    expect(authorized((await transition(t.exam!, 'board_review')).status)).toBe(true);
    expect((await transition(t.exam!, 'approved')).status).toBe(403);
    expect((await transition(t.exam!, 'published')).status).toBe(403);
    expect((await api.as(t.exam!).post('/api/academics/results/publish').send({})).status).toBe(403);
    expect((await api.as(t.exam!).get('/api/academics/regulations')).status).toBe(200);
  }, 300_000);

  it('HOD and the academic coordinator keep their academics work but cannot approve or publish', async () => {
    expect((await transition(t.hod!, 'approved')).status).toBe(403);
    expect(authorized((await api.as(t.hod!).post('/api/academics/timetables').send({})).status)).toBe(true);
    expect((await api.as(t.acopsAc!).post('/api/academics/results/publish').send({})).status).toBe(403);
    expect(authorized((await api.as(t.acopsAc!).post('/api/academics/curriculum').send({})).status)).toBe(true);
  }, 300_000);

  it('the principal approves and publishes but does not run exam operations', async () => {
    expect((await api.as(t.principal!).post('/api/academics/exam-schedules').send({})).status).toBe(403);
    const r = await transition(t.principal!, 'approved');
    expect(r.status).toBe(200);
  }, 300_000);

  it('an admin approving needs a reason, and the override is audited', async () => {
    expect((await transition(t.admin!, 'published')).status).toBe(400);
    const ok = await transition(t.admin!, 'published', { reason: 'Principal on leave; board minute 14 authorises' });
    expect(ok.status).toBe(200);
    const audit = await AuditLog.findOne({ collegeId: fx.collegeId, entityName: 'Result Transition → published' }).sort({ timestamp: -1 }).lean();
    expect(JSON.stringify(audit?.changes)).toContain('Administrator override');
    // put res2 back to computed for the visibility tests below
    await SemesterResult.updateOne({ _id: res2._id }, { $set: { status: 'computed' }, $unset: { publishedAt: 1 } });
  }, 300_000);
});

describe('S4 — students see only official records', () => {
  it('semester results, grade cards and backlogs are limited to published semesters', async () => {
    const results = await api.as(s1Token).get('/api/academics/semester-results');
    expect(results.status).toBe(200);
    expect(results.body.items.map((r: any) => String(r._id))).toEqual([String(res1._id)]);
    const cards = await api.as(s1Token).get('/api/academics/grade-cards');
    expect(cards.body.items.map((r: any) => String(r._id))).toEqual([String(card1._id)]);
    const backlogs = await api.as(s1Token).get('/api/academics/backlogs');
    expect(backlogs.body.items).toHaveLength(1);
    expect(String(backlogs.body.items[0].semesterId?._id ?? backlogs.body.items[0].semesterId)).toBe(String(fx.sem1._id));
  }, 300_000);

  it('hall tickets: only issued ones, by list or by id', async () => {
    const list = await api.as(s1Token).get('/api/academics/hall-tickets');
    expect(list.body.items.map((r: any) => String(r._id))).toEqual([String(htIssued._id)]);
    expect((await api.as(s1Token).get(`/api/academics/hall-tickets/${htDraft._id}`)).status).toBe(404);
    expect((await api.as(s1Token).get(`/api/academics/hall-tickets/${htIssued._id}`)).status).toBe(200);
  }, 300_000);

  it('another student\'s summary and attendance report are not reachable by id', async () => {
    expect((await api.as(s1Token).get(`/api/academics/students/${s2}/academic-summary`)).status).toBe(404);
    expect((await api.as(s1Token).get(`/api/academics/students/${s2}/attendance-report?semesterId=${fx.sem1._id}`)).status).toBe(404);
    const own = await api.as(s1Token).get(`/api/academics/students/${s1}/academic-summary`);
    expect(own.status).toBe(200);
    expect(own.body.semesterResults).toHaveLength(1);
  }, 300_000);

  it('the cohort dashboard is refused to students and counts published results only', async () => {
    expect((await api.as(s1Token).get(`/api/academics/dashboards/academic-performance?semesterId=${fx.sem2._id}`)).status).toBe(403);
    const sem2 = await api.as(t.admin!).get(`/api/academics/dashboards/academic-performance?semesterId=${fx.sem2._id}`);
    expect(sem2.status).toBe(200);
    expect(sem2.body.totalStudents).toBe(0);
  }, 300_000);

  it('transcripts use published semesters only; staff still see draft results', async () => {
    expect((await api.as(t.adminP!).post('/api/academics/transcripts/generate').send({ studentId: s1, transcriptType: 'semester', semesterId: String(fx.sem2._id) })).status).toBe(409);
    expect((await api.as(t.adminP!).post('/api/academics/transcripts/generate').send({ studentId: s1, transcriptType: 'semester', semesterId: String(fx.sem1._id) })).status).toBe(201);
    const staff = await api.as(t.admin!).get('/api/academics/semester-results');
    expect(staff.body.items.length).toBe(2);
  }, 300_000);
});

describe('S4 — GATE 2 follow-ups & Task 2/4 visibility protections', () => {
  it('internal marks require assessmentId (400), work for faculty/HOD, and enforce student/department/institution isolation', async () => {
    expect((await api.as(s1Token).get('/api/academics/internal-marks')).status).toBe(400);
    expect((await api.as(t.faculty!).get('/api/academics/internal-marks')).status).toBe(400);
    expect((await api.as(t.hod!).get('/api/academics/internal-marks')).status).toBe(400);

    const own = await api.as(s1Token).get(`/api/academics/internal-marks?assessmentId=${assessmentId}`);
    expect(own.status).toBe(200);
    expect(own.body).toHaveLength(1);
    expect(own.body[0].marksObtained).toBe(18);

    const facRes = await api.as(t.faculty!).get(`/api/academics/internal-marks?assessmentId=${assessmentId}`);
    expect(facRes.status).toBe(200);
    expect(facRes.body).toHaveLength(3);

    const hodRes = await api.as(t.hod!).get(`/api/academics/internal-marks?assessmentId=${assessmentId}`);
    expect(hodRes.status).toBe(200);
    // CSE HOD sees only CSE students (s1, s2), never ECE student (sEce).
    expect(hodRes.body.map((m: any) => String(m.studentId?._id ?? m.studentId)).sort()).toEqual([s1, s2].sort());

    const staff = await api.as(t.admin!).get(`/api/academics/internal-marks?assessmentId=${assessmentId}`);
    expect(staff.body).toHaveLength(3);

    const otherCollege = await api.as(t.otherAdmin!).get(`/api/academics/internal-marks?assessmentId=${assessmentId}`);
    expect(otherCollege.status).toBe(200);
    expect(otherCollege.body).toEqual([]);
  }, 300_000);

  it('external marks only show regular marks of published semesters (never unpublished supplementary/improvement)', async () => {
    const ext = await api.as(s1Token).get('/api/academics/external-marks');
    expect(ext.status).toBe(200);
    expect(ext.body.items.map((m: any) => ({ examType: m.examType, marks: m.marksObtained }))).toEqual([
      { examType: 'regular', marks: 61 },
    ]);
    expect((await api.as(s1Token).get(`/api/academics/backlogs/${backlog2._id}`)).status).toBe(404);
    expect((await api.as(t.admin!).get(`/api/academics/backlogs/${backlog2._id}`)).status).toBe(200);
  }, 300_000);

  it('revaluation requests and parent/cross-student visibility follow publication and isolation rules', async () => {
    const revList = await api.as(s1Token).get('/api/academics/revaluation-requests');
    expect(revList.status).toBe(200);
    expect(revList.body.items.map((r: any) => String(r._id))).toEqual([String(rev1._id)]);
    expect((await api.as(s1Token).get(`/api/academics/revaluation-requests/${rev2._id}`)).status).toBe(404);
    expect((await api.as(s1Token).get(`/api/academics/revaluation-requests/${rev1._id}`)).status).toBe(200);
    expect((await api.as(t.otherAdmin!).get(`/api/academics/revaluation-requests/${rev1._id}`)).status).toBe(404);

    // Parent without linked student sees nothing on lists and 404 on student summary/attendance.
    expect((await api.as(parentToken).get('/api/academics/semester-results')).body.items).toEqual([]);
    expect((await api.as(parentToken).get('/api/academics/external-marks')).body.items).toEqual([]);
    expect((await api.as(parentToken).get(`/api/academics/students/${s1}/academic-summary`)).status).toBe(404);
  }, 300_000);

  it('eligibility and attendance checks refuse another student; evaluator directory is staff-only', async () => {
    expect((await api.as(s1Token).get(`/api/academics/eligibility/check?studentId=${s2}&semesterId=${fx.sem1._id}`)).status).toBe(404);
    expect((await api.as(s1Token).get(`/api/academics/attendance/check-threshold?studentId=${s2}&courseOfferingId=${new Types.ObjectId()}`)).status).toBe(404);
    expect((await api.as(s1Token).post('/api/academics/attendance/compute-summary').send({ studentId: s2, courseOfferingId: String(new Types.ObjectId()) })).status).toBe(403);
    expect((await api.as(s1Token).get('/api/academics/exam-config/evaluators')).status).toBe(403);
    expect((await api.as(t.admin!).get('/api/academics/exam-config/evaluators')).status).toBe(200);
  }, 300_000);

  it('attendance records, submissions, quiz attempts and offering rosters enforce parent/student/department scope', async () => {
    expect((await api.as(s1Token).get('/api/academics/attendance-records')).status).toBe(400);
    expect((await api.as(s1Token).get('/api/academics/submissions')).status).toBe(400);
    expect((await api.as(s1Token).get('/api/academics/quiz-attempts')).status).toBe(400);

    const ownAtt = await api.as(s1Token).get(`/api/academics/attendance-records?sessionId=${sessionId}`);
    expect(ownAtt.status).toBe(200);
    expect(ownAtt.body.map((r: any) => String(r.studentId?._id ?? r.studentId))).toEqual([s1]);

    const ownSub = await api.as(s1Token).get(`/api/academics/submissions?assignmentId=${assignmentId}`);
    expect(ownSub.status).toBe(200);
    expect(ownSub.body.map((r: any) => String(r.studentId?._id ?? r.studentId))).toEqual([s1]);

    const hodQuiz = await api.as(t.hod!).get(`/api/academics/quiz-attempts?quizId=${quizId}`);
    expect(hodQuiz.status).toBe(200);
    expect(hodQuiz.body.map((r: any) => String(r.studentId?._id ?? r.studentId))).toEqual([s1]);

    expect((await api.as(s1Token).get(`/api/academics/offerings/${off2Id}/roster`)).status).toBe(403);
    expect((await api.as(t.hod!).get(`/api/academics/offerings/${off2Id}/roster`)).status).toBe(200);
  }, 300_000);
});

describe('S5 — official results cannot be silently changed', () => {
  it('published semester results refuse update and delete; status cannot be set through CRUD', async () => {
    expect((await api.as(t.admin!).put(`/api/academics/semester-results/${res1._id}`).send({ sgpa: 9.5 })).status).toBe(409);
    expect((await api.as(t.admin!).delete(`/api/academics/semester-results/${res1._id}`)).status).toBe(409);
    await api.as(t.admin!).put(`/api/academics/semester-results/${res2._id}`).send({ status: 'published', sgpa: 6.5 });
    expect((await SemesterResult.findById(res2._id).lean())?.status).toBe('computed');
    const created = await api.as(t.admin!).post('/api/academics/semester-results').send({ studentId: s2, semesterId: String(fx.sem1._id), sgpa: 5, cgpa: 5, totalCreditsEarned: 0, totalCreditsRegistered: 4, backlogs: 1, result: 'fail', status: 'published' });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');
  }, 300_000);

  it('grade cards of a published semester are frozen; draft semesters stay editable', async () => {
    expect((await api.as(t.admin!).put(`/api/academics/grade-cards/${card1._id}`).send({ grade: 'O' })).status).toBe(409);
    expect((await api.as(t.admin!).delete(`/api/academics/grade-cards/${card1._id}`)).status).toBe(409);
    expect((await api.as(t.admin!).post('/api/academics/grade-cards').send({ studentId: s1, semesterId: String(fx.sem1._id), courseId: String(course2._id), internalMarks: 1, externalMarks: 1, totalMarks: 2, grade: 'F', gradePoints: 0, credits: 4, result: 'fail' })).status).toBe(409);
    expect((await api.as(t.admin!).put(`/api/academics/grade-cards/${card2._id}`).send({ grade: 'A' })).status).toBe(200);
  }, 300_000);

  it('bulk mark entry skips locked students, records 0 as a fail and absence only when stated', async () => {
    const r = await api.as(t.admin!).post('/api/academics/external-marks/bulk-enter').send({
      semesterId: String(fx.sem1._id), courseId: String(course._id), examType: 'regular',
      marks: [{ studentId: s1, marksObtained: 70, maxMarks: 100 }, { studentId: s2, marksObtained: 0, maxMarks: 100 }],
    });
    expect(r.status).toBe(201);
    expect(r.body.skippedLocked).toEqual([s1]);
    expect((await ExternalMark.findOne({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, examType: 'regular' }).lean())?.marksObtained).toBe(61);
    expect((await ExternalMark.findOne({ studentId: s2, semesterId: fx.sem1._id }).lean())?.result).toBe('fail');
    await api.as(t.admin!).post('/api/academics/external-marks/bulk-enter').send({
      semesterId: String(fx.sem2._id), courseId: String(course2._id), examType: 'regular',
      marks: [{ studentId: s2, marksObtained: 0, maxMarks: 100, absent: true }],
    });
    expect((await ExternalMark.findOne({ studentId: s2, semesterId: fx.sem2._id }).lean())?.result).toBe('absent');
  }, 300_000);

  it('recomputation leaves published results alone and reports them', async () => {
    const r = await api.as(t.admin!).post('/api/academics/semester-results/compute').send({ semesterId: String(fx.sem1._id) });
    expect(r.status).toBe(200);
    expect(r.body.skippedLocked).toContain(s1);
    const after = await SemesterResult.findById(res1._id).lean();
    expect(after?.status).toBe('published');
    expect(after?.sgpa).toBe(8);
  }, 300_000);

  it('grade computation reports missing internal marks as incomplete and removes the stale card and untouched backlog an earlier run left', async () => {
    await ExternalMark.findOneAndUpdate(
      { collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, examType: 'regular' },
      { $set: { maxMarks: 100, marksObtained: 20, result: 'fail' } },
      { upsert: true },
    );
    expect(await GradeCard.countDocuments({ _id: card2._id })).toBe(1);
    expect(await Backlog.countDocuments({ studentId: s1, courseId: course2._id })).toBe(1);
    const r = await api.as(t.admin!).post('/api/academics/grades/compute').send({ semesterId: String(fx.sem2._id) });
    expect(r.status).toBe(201);
    expect(r.body.incomplete).toEqual([{ studentId: s1, courseId: String(course2._id), reason: 'internal_missing' }]);
    expect(await GradeCard.countDocuments({ studentId: s1, semesterId: fx.sem2._id })).toBe(0);
    expect(await Backlog.countDocuments({ studentId: s1, courseId: course2._id })).toBe(0);
  }, 300_000);

  it('Data M2: editing grade cards, regular marks, or revaluation under board_review reopens to computed; locked revaluation is 409', async () => {
    // Revaluation on published sem1 refuses 409.
    expect((await api.as(t.admin!).put(`/api/academics/revaluation-requests/${rev1._id}/process`).send({ action: 'complete', revaluedMarks: 80, outcome: 'marks_increased' })).status).toBe(409);

    // Put res2 into board_review, then mutate a GradeCard -> must revert to computed (and audit).
    await SemesterResult.updateOne({ _id: res2._id }, { $set: { status: 'board_review' } });
    const tempCard = await GradeCard.create({
      collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, courseId: course2._id,
      internalMarks: 25, externalMarks: 40, totalMarks: 65, grade: 'B+', gradePoints: 7, credits: 4, result: 'pass',
    });
    await api.as(t.admin!).put(`/api/academics/grade-cards/${tempCard._id}`).send({ grade: 'A', gradePoints: 8 }).expect(200);
    expect((await SemesterResult.findById(res2._id).lean())?.status).toBe('computed');

    // Back to board_review, then complete revaluation on sem2 with marks still below 40 -> stays fail, reopens to computed.
    await SemesterResult.updateOne({ _id: res2._id }, { $set: { status: 'board_review' } });
    const revOk = await api.as(t.admin!).put(`/api/academics/revaluation-requests/${rev2._id}/process`).send({ action: 'complete', revaluedMarks: 35, outcome: 'marks_increased' });
    expect(revOk.status).toBe(200);
    const updatedMark = await ExternalMark.findOne({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, examType: 'regular' }).lean();
    expect(updatedMark?.marksObtained).toBe(35);
    expect(updatedMark?.result).toBe('fail');
    expect((await SemesterResult.findById(res2._id).lean())?.status).toBe('computed');
    await GradeCard.deleteOne({ _id: tempCard._id });
  }, 300_000);
});

describe('department scope on bulk examination operations', () => {
  it('HOD cannot write marks or transition results of another department', async () => {
    const eceRes = await SemesterResult.create({
      collegeId: fx.collegeId, studentId: sEce, semesterId: fx.sem2._id,
      sgpa: 7, cgpa: 7, totalCreditsEarned: 4, totalCreditsRegistered: 4, backlogs: 0, result: 'pass', status: 'computed',
    });
    const bulkOther = await api.as(t.hod!).post('/api/academics/external-marks/bulk-enter').send({
      semesterId: String(fx.sem2._id), courseId: String(course2._id), examType: 'regular',
      marks: [{ studentId: sEce, marksObtained: 55, maxMarks: 100 }],
    });
    expect(bulkOther.status).toBe(403);

    await transition(t.hod!, 'board_review');
    expect((await SemesterResult.findById(res2._id).lean())?.status).toBe('board_review');
    expect((await SemesterResult.findById(eceRes._id).lean())?.status).toBe('computed');
    expect((await api.as(t.hod!).post('/api/academics/exam-fees/generate').send({ studentId: sEce, semesterId: String(fx.sem2._id), examType: 'regular', feeAmount: 1000 })).status).toBe(404);
    expect((await api.as(t.hod!).post('/api/academics/transcripts/generate').send({ studentId: sEce, transcriptType: 'semester', semesterId: String(fx.sem2._id) })).status).toBe(404);
    await SemesterResult.updateOne({ _id: res2._id }, { $set: { status: 'computed' } });
    await SemesterResult.deleteOne({ _id: eceRes._id });
  }, 300_000);
});

describe('promotion acts on published results only', () => {
  it('skips computed results and reports them', async () => {
    const r = await api.as(t.admin!).post('/api/academics/results/promote').send({ semesterId: String(fx.sem2._id), programmeId: String(fx.btech._id) });
    expect(r.status).toBe(200);
    expect(r.body.promoted).toBe(0);
    expect(r.body.skippedUnpublished).toBe(1);
  }, 300_000);
});

describe('institution isolation', () => {
  it('an admin of another college cannot read or modify these records', async () => {
    expect((await api.as(t.otherAdmin!).put(`/api/academics/grade-cards/${card1._id}`).send({ grade: 'O' })).status).toBe(404);
    expect((await api.as(t.otherAdmin!).delete(`/api/academics/semester-results/${res2._id}`)).status).toBe(404);
    const list = await api.as(t.otherAdmin!).get('/api/academics/semester-results');
    expect(list.body.items).toHaveLength(0);
  }, 300_000);
});
