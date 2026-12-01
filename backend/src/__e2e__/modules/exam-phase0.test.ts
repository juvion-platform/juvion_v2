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
import { AuditLog } from '../../shared/audit';
import { invalidatePolicies } from '../../shared/rbac/cache';

/**
 * 012 Phase 0 — examination safety, end to end over HTTP with RBAC enforced:
 * sub-domain enforcement and approval separation (S2), result visibility (S4),
 * official-result locks (S5) and the grading safety fixes reachable over HTTP (S6).
 */
let api: TestApi;
let fx: BaseFixtures;
const t: Record<string, string> = {};
let s1: string; let s2: string; let s1Token: string;
let course: any; let course2: any;
let res1: any; let res2: any; let card1: any; let card2: any; let htIssued: any; let htDraft: any;

const authorized = (status: number) => status !== 403;

async function staffUser(code: string, persona: string): Promise<string> {
  const person = await Person.create({ collegeId: fx.collegeId, name: code, phone: `97${Math.floor(Math.random() * 1e8)}` });
  await Staff.create({ collegeId: fx.collegeId, personId: person._id, employeeCode: `E-${code}`, designation: code, departmentId: fx.cse._id, staffType: 'administrative', status: 'active' });
  return (await createTestUser({ collegeId: fx.collegeId, role: 'staff', personaType: persona, name: code, email: `${code.toLowerCase()}@exam0.test`, personId: String(person._id) })).token;
}

beforeAll(async () => {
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
  s1 = String(st1.student._id); s2 = String(st2.student._id); s1Token = st1.token;

  course = await createTestCourse(fx.collegeId, { regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
  course2 = await createTestCourse(fx.collegeId, { regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
  const off2 = await createTestCourseOffering(fx.collegeId, { courseId: String(course2._id), semesterId: String(fx.sem2._id), sectionId: String(fx.cseSection._id), facultyId: String(fac.faculty._id) });
  await createTestEnrollment(fx.collegeId, { studentId: s1, courseOfferingId: String(off2._id), semesterId: String(fx.sem2._id) });

  const sr = { totalCreditsEarned: 4, totalCreditsRegistered: 4, backlogs: 0, result: 'pass' as const };
  res1 = await SemesterResult.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, sgpa: 8, cgpa: 8, ...sr, status: 'published', publishedAt: new Date() });
  res2 = await SemesterResult.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, sgpa: 6, cgpa: 7, ...sr, status: 'computed' });
  const gc = { internalMarks: 30, externalMarks: 50, totalMarks: 80, grade: 'A+', gradePoints: 9, credits: 4, result: 'pass' as const };
  card1 = await GradeCard.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, courseId: course._id, ...gc });
  card2 = await GradeCard.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, courseId: course2._id, ...gc });
  htIssued = await HallTicket.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id, hallTicketNumber: 'HT-0001', examType: 'regular', courses: [], eligibilityStatus: 'eligible', status: 'issued' });
  htDraft = await HallTicket.create({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem2._id, hallTicketNumber: 'HT-0002', examType: 'regular', courses: [], eligibilityStatus: 'conditional', status: 'draft' });
  await Backlog.create({ collegeId: fx.collegeId, studentId: s1, courseId: course._id, semesterId: fx.sem1._id, originalExamType: 'regular', attempts: 1 });
  await Backlog.create({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, originalExamType: 'regular', attempts: 1 });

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
    expect(await ExternalMark.countDocuments({ collegeId: fx.collegeId, studentId: s1, semesterId: fx.sem1._id })).toBe(0);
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

  it('grade computation reports missing internal marks as incomplete and writes no grade card or backlog for them', async () => {
    await ExternalMark.create({ collegeId: fx.collegeId, studentId: s1, courseId: course2._id, semesterId: fx.sem2._id, examType: 'regular', maxMarks: 100, marksObtained: 20, result: 'fail' });
    await Backlog.deleteMany({ collegeId: fx.collegeId, courseId: course2._id });
    await GradeCard.deleteMany({ _id: card2._id });
    const r = await api.as(t.admin!).post('/api/academics/grades/compute').send({ semesterId: String(fx.sem2._id) });
    expect(r.status).toBe(201);
    expect(r.body.incomplete).toEqual([{ studentId: s1, courseId: String(course2._id), reason: 'internal_missing' }]);
    expect(await GradeCard.countDocuments({ studentId: s1, semesterId: fx.sem2._id })).toBe(0);
    expect(await Backlog.countDocuments({ studentId: s1, courseId: course2._id })).toBe(0);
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
