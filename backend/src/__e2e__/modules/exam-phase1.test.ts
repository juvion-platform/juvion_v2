import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Types } from 'mongoose';
import { getTestApp, cleanupTestApp } from '../setup/test-app';
import { seedBase, BaseFixtures } from '../setup/seed-base';
import { createTestApi, TestApi } from '../helpers/request';
import { createTestUser } from '../factories/user.factory';
import { createTestStudent } from '../factories/student.factory';
import { createTestCourse, createTestFaculty, createTestCourseOffering } from '../factories/academic.factory';
import { College } from '../../models/College';
import { AcademicYear } from '../../models/academic-structure/AcademicYear';
import { Semester } from '../../models/academic-structure/Semester';
import { Regulation } from '../../models/academic-structure/Regulation';
import { Person } from '../../models/people/Person';
import { Staff } from '../../models/people/Staff';
import { Faculty } from '../../models/people/Faculty';
import { ExamRegistration } from '../../models/academic-ops/ExamRegistration';
import { ExamSchedule } from '../../models/academic-ops/ExamSchedule';
import { ExamSession } from '../../models/academic-ops/ExamSession';
import { invalidatePolicies } from '../../shared/rbac/cache';

let api: TestApi;
let fx: BaseFixtures;
const t: Record<string, string> = {};
let otherCollegeId: string;
let otherAyId: string;
let cseStudentId: string;
let eceStudentId: string;
let courseId: string;
let offeringId: string;
let facultyPersonId: string;
let studentToken: string;

async function staffUser(code: string, persona: string): Promise<string> {
  const person = await Person.create({ collegeId: fx.collegeId, name: code, phone: `96${Math.floor(Math.random() * 1e8)}` });
  await Staff.create({
    collegeId: fx.collegeId,
    personId: person._id,
    employeeCode: `E-P1-${code}`,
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
    email: `${code.toLowerCase()}@exam1.test`,
    personId: String(person._id),
  });
  return u.token;
}

describe('012 Phase 1 — Examination Branch APIs, Dashboard, Sessions, Policies & Config E2E', () => {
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
    t.exam = await staffUser('EXAM', 'ST-EXAM');
    t.reg = await staffUser('REG', 'ST-REG');

    const hodCsePerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD CSE P1', phone: '9555000001' });
    await Faculty.create({ collegeId: fx.collegeId, personId: hodCsePerson._id, employeeCode: 'HOD-CSE-P1', designation: 'HOD', departmentId: fx.cse._id, contractType: 'regular', status: 'active' });
    t.hodCse = (await createTestUser({ collegeId: fx.collegeId, role: 'hod', personaType: 'F-HOD', personas: ['F-HOD', 'F-FAC'], name: 'HOD CSE P1', email: 'hodcse@exam1.test', personId: String(hodCsePerson._id) })).token;

    const hodEcePerson = await Person.create({ collegeId: fx.collegeId, name: 'HOD ECE P1', phone: '9555000002' });
    await Faculty.create({ collegeId: fx.collegeId, personId: hodEcePerson._id, employeeCode: 'HOD-ECE-P1', designation: 'HOD', departmentId: fx.ece._id, contractType: 'regular', status: 'active' });
    t.hodEce = (await createTestUser({ collegeId: fx.collegeId, role: 'hod', personaType: 'F-HOD', personas: ['F-HOD', 'F-FAC'], name: 'HOD ECE P1', email: 'hodece@exam1.test', personId: String(hodEcePerson._id) })).token;

    const fac = await createTestFaculty(fx.collegeId, { departmentId: String(fx.cse._id) });
    facultyPersonId = String(fac.faculty.personId);
    t.faculty = fac.token;

    const baseStu = { branchId: String(fx.cseBranch._id), programmeId: String(fx.btech._id), batchId: String(fx.batch._id) };
    const s1 = await createTestStudent(fx.collegeId, baseStu);
    const s2 = await createTestStudent(fx.collegeId, { ...baseStu, branchId: String(fx.eceBranch._id) });
    cseStudentId = String(s1.student._id);
    eceStudentId = String(s2.student._id);
    studentToken = s1.token!;

    const c = await createTestCourse(fx.collegeId, { regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
    courseId = String(c._id);
    const off = await createTestCourseOffering(fx.collegeId, { courseId, semesterId: String(fx.sem1._id), sectionId: String(fx.cseSection._id), facultyId: String(fac.faculty._id) });
    offeringId = String(off._id);

    // Other college fixtures for cross-institution isolation tests
    const otherCollege = await College.create({
      name: 'Other Inst',
      code: 'OTH',
      address: { line1: '2', city: 'Hyd', state: 'TS', pincode: '500001' },
      contactEmail: 'oth@test.edu',
      contactPhone: '9000000002',
      subscription: { plan: 'premium', status: 'active' },
      status: 'active',
    });
    otherCollegeId = String(otherCollege._id);
    const otherAy = await AcademicYear.create({
      collegeId: otherCollege._id,
      code: 'AY-OTH',
      label: 'AY Other',
      startDate: new Date('2026-07-01'),
      endDate: new Date('2027-06-30'),
      isCurrent: true,
    });
    otherAyId = String(otherAy._id);
    await Regulation.create({
      collegeId: otherCollege._id,
      code: 'OTH-R',
      name: 'Other Reg',
      effectiveFromYear: 2022,
      totalCredits: 160,
      maxYears: 8,
    });
    t.otherAdmin = (await createTestUser({ collegeId: otherCollegeId, role: 'admin', personaType: 'L-ADM', name: 'Other Admin', email: 'othadmin@exam1.test' })).token;
  }, 60_000);

  afterAll(async () => {
    process.env.RBAC_ENFORCE = prevRbac;
    await cleanupTestApp();
  });

  it('7 Exam Config Entities: enforces Zod validation, ref ownership, FK delete guards, and search filtering', async () => {
    // 1. ExamRoom: grid smaller than capacity -> 400; valid -> 201; search works
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/rooms').send({
        code: 'R-SMALL',
        name: 'Small Grid',
        capacity: 60,
        layout: { rows: 5, cols: 5 },
      })).status,
    ).toBe(400);

    const roomRes = await api.as(t.exam!).post('/api/academics/exam-config/rooms').send({
      code: 'EX-TEST-101',
      name: 'Hall 101',
      capacity: 60,
      layout: { rows: 6, cols: 10 },
      approvedFor: ['regular'],
    });
    expect(roomRes.status).toBe(201);
    const roomId = roomRes.body._id;

    // Faculty / Principal / Student cannot write exam config
    expect((await api.as(t.faculty!).post('/api/academics/exam-config/rooms').send({ code: 'X', name: 'X', capacity: 10 })).status).toBe(403);
    expect((await api.as(t.principal!).post('/api/academics/exam-config/rooms').send({ code: 'X', name: 'X', capacity: 10 })).status).toBe(403);
    expect((await api.as(studentToken).get('/api/academics/exam-config/rooms')).status).toBe(403);

    // Search works on rooms
    const searchedRooms = await api.as(t.exam!).get('/api/academics/exam-config/rooms?search=EX-TEST-101');
    expect(searchedRooms.status).toBe(200);
    expect(searchedRooms.body.items.length).toBe(1);

    // 2. ExamCentreTemplate: cross-college room rejected -> 400; valid -> 201 -> blocks deleting referenced room (409)
    const otherRoomRes = await api.as(t.otherAdmin!).post('/api/academics/exam-config/rooms').send({
      code: 'OTH-R1',
      name: 'Other Room',
      capacity: 30,
    });
    expect(otherRoomRes.status).toBe(201);
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/centre-templates').send({
        code: 'CTR-BAD',
        name: 'Bad Centre',
        rooms: [{ examRoomId: otherRoomRes.body._id, invigilatorCount: 1 }],
      })).status,
    ).toBe(400);

    const ctrRes = await api.as(t.exam!).post('/api/academics/exam-config/centre-templates').send({
      code: 'CTR-101',
      name: 'Main Centre',
      rooms: [{ examRoomId: roomId, invigilatorCount: 2 }],
      defaultDurationMinutes: 180,
    });
    expect(ctrRes.status).toBe(201);
    expect((await api.as(t.exam!).delete(`/api/academics/exam-config/rooms/${roomId}`)).status).toBe(409);

    // 3. Evaluator: external requires externalInstitution (400); internal links real personId (201)
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/evaluators').send({
        kind: 'external',
        name: 'No Institution',
      })).status,
    ).toBe(400);

    const evalRes = await api.as(t.exam!).post('/api/academics/exam-config/evaluators').send({
      kind: 'internal',
      personId: facultyPersonId,
      name: 'Dr. Phase1 Faculty',
      subjectsApproved: ['CS101'],
      honorariumPerScript: 50,
    });
    expect(evalRes.status).toBe(201);

    // 4. GradeTemplate: duplicate band letter, invalid fail GP, inverted GP, or >100% -> 400
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/grade-templates').send({
        name: 'Dup Band',
        scheme: 'absolute',
        basis: 'percentage',
        bands: [
          { letter: 'A', minValue: 80, gradePoint: 9 },
          { letter: 'A', minValue: 70, gradePoint: 8 },
        ],
      })).status,
    ).toBe(400);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/grade-templates').send({
        name: 'Bad Fail GP',
        scheme: 'absolute',
        basis: 'percentage',
        bands: [
          { letter: 'A', minValue: 70, gradePoint: 8 },
          { letter: 'F', minValue: 0, gradePoint: 2 },
        ],
      })).status,
    ).toBe(400);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/grade-templates').send({
        name: 'Inverted GP Order',
        scheme: 'absolute',
        basis: 'percentage',
        bands: [
          { letter: 'O', minValue: 90, gradePoint: 8 },
          { letter: 'A', minValue: 70, gradePoint: 9 },
          { letter: 'F', minValue: 0, gradePoint: 0 },
        ],
      })).status,
    ).toBe(400);

    // 5. QuestionPaperSchema: section total must match totalMarks
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/question-papers').send({
        name: 'Bad Sum',
        examType: 'regular',
        sections: [{ name: 'A', questionCount: 5, marksPerQuestion: 2, internalChoice: false }],
        totalMarks: 70,
        durationMinutes: 180,
      })).status,
    ).toBe(400);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/question-papers').send({
        name: 'Good Sum',
        examType: 'regular',
        courseId,
        sections: [
          { name: 'A', questionCount: 5, marksPerQuestion: 2, internalChoice: false },
          { name: 'B', questionCount: 5, marksPerQuestion: 12, internalChoice: true },
        ],
        totalMarks: 70,
        durationMinutes: 180,
      })).status,
    ).toBe(201);

    // 6. SignatureType: validUntil < validFrom -> 400
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/signatures').send({
        role: 'principal',
        label: 'Principal',
        versions: [
          {
            versionNumber: 1,
            holderName: 'Dr P',
            holderDesignation: 'Principal',
            imageUrl: 'metadata://unconnected-storage/p.png',
            validFrom: '2026-06-01',
            validUntil: '2025-01-01',
          },
        ],
      })).status,
    ).toBe(400);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/signatures').send({
        role: 'controller_of_examinations',
        label: 'Controller of Examinations',
        versions: [
          {
            versionNumber: 1,
            holderName: 'Dr CoE',
            holderDesignation: 'CoE',
            imageUrl: 'metadata://unconnected-storage/coe.png',
            validFrom: '2025-06-01',
            status: 'active',
          },
        ],
      })).status,
    ).toBe(201);

    // 7. MoocSubject: invalid URL -> 400; valid -> 201
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/mooc-subjects').send({
        code: 'M-BAD',
        title: 'Bad URL',
        provider: 'NPTEL',
        credits: 3,
        providerUrl: 'not-a-url',
      })).status,
    ).toBe(400);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-config/mooc-subjects').send({
        code: 'NPTEL-DS',
        title: 'Data Structures MOOC',
        provider: 'NPTEL',
        credits: 3,
        equivalentCourseId: courseId,
        mentorPersonId: facultyPersonId,
        providerUrl: 'https://nptel.ac.in/courses/106',
      })).status,
    ).toBe(201);
  });

  it('Versioned ExamPolicies: validates weightage/thresholds, enforces immutability & GradeTemplate lock, and supports v(n+1)', async () => {
    const gtRes = await api.as(t.exam!).post('/api/academics/exam-config/grade-templates').send({
      name: 'DEMO Standard 10-Point',
      scheme: 'absolute',
      basis: 'percentage',
      maxMarks: 100,
      bands: [
        { letter: 'O', minValue: 90, gradePoint: 10 },
        { letter: 'A+', minValue: 80, gradePoint: 9 },
        { letter: 'B', minValue: 40, gradePoint: 6 },
        { letter: 'F', minValue: 0, gradePoint: 0 },
      ],
    });
    expect(gtRes.status).toBe(201);
    const gtId = gtRes.body._id;

    // Weightage != 100 -> 400
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-policies').send({
        code: 'POL-BAD-WT',
        name: 'Bad Weight',
        initialVersion: { internalWeightage: 30, externalWeightage: 60, practicalWeightage: 0 },
      })).status,
    ).toBe(400);

    // Create incomplete draft policy (no gradeTemplateId)
    const draftPol = await api.as(t.exam!).post('/api/academics/exam-policies').send({
      code: 'POL-DEMO-1',
      name: 'DEMO Regular Policy',
      examType: 'regular',
      regulationId: fx.regulation._id,
      programmeId: fx.btech._id,
      isDemoPolicy: true,
    });
    expect(draftPol.status).toBe(201);
    const polId = draftPol.body._id;
    const v1Id = draftPol.body.versions[0]._id;
    expect(draftPol.body.versions[0].isIncompleteGrading).toBe(true);

    // Publishing without a Grade Template fails (400)
    expect((await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions/${v1Id}/publish`)).status).toBe(400);

    // Assign Grade Template to v1 draft & publish
    const updV1 = await api.as(t.exam!).put(`/api/academics/exam-policies/${polId}/versions/${v1Id}`).send({
      gradeTemplateId: gtId,
    });
    expect(updV1.status).toBe(200);
    expect(updV1.body.isIncompleteGrading).toBe(false);

    const pubV1 = await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions/${v1Id}/publish`);
    expect(pubV1.status).toBe(200);
    expect(pubV1.body.status).toBe('published');
    expect(pubV1.body.gradeTemplateSnapshot.bands.length).toBe(4);

    // Editing published v1 or referenced GradeTemplate in place fails (409)
    expect(
      (await api.as(t.exam!).put(`/api/academics/exam-policies/${polId}/versions/${v1Id}`).send({ maxGraceMarks: 2 })).status,
    ).toBe(409);
    expect(
      (await api.as(t.exam!).put(`/api/academics/exam-config/grade-templates/${gtId}`).send({ name: 'Tampered' })).status,
    ).toBe(409);
    expect(
      (await api.as(t.exam!).delete(`/api/academics/exam-config/grade-templates/${gtId}`)).status,
    ).toBe(409);

    // Clone into v2, modify draft, publish v2 -> v1 becomes superseded while snapshot remains intact
    const v2Res = await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions`).send({
      cloneFromVersionId: v1Id,
      summary: 'Adjust backlogs limit',
    });
    expect(v2Res.status).toBe(201);
    expect(v2Res.body.version).toBe(2);
    expect(v2Res.body.status).toBe('draft');

    await api.as(t.exam!).put(`/api/academics/exam-policies/${polId}/versions/${v2Res.body._id}`).send({
      maxBacklogsForPromotion: 6,
    });
    const pubV2 = await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions/${v2Res.body._id}/publish`);
    expect(pubV2.status).toBe(200);

    const fetched = await api.as(t.exam!).get(`/api/academics/exam-policies/${polId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.latestVersion).toBe(2);
    const v1After = fetched.body.versions.find((v: any) => v.version === 1);
    expect(v1After.status).toBe('superseded');
    expect(v1After.gradeTemplateSnapshot.bands.length).toBe(4);

    // Link a historical regular session pinned to v2, then publish v3 -> session keeps v2 pin & v2 becomes superseded
    const histSessRes = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'REG-HIST-PIN',
      name: 'Historical Regular Pinned v2',
      examType: 'regular',
      academicYearId: fx.ay._id,
      semesterIds: [fx.sem1._id],
      programmeIds: [fx.btech._id],
      regulationId: fx.regulation._id,
      examPolicyId: polId,
      registrationOpenAt: '2026-08-01',
      registrationCloseAt: '2026-08-15',
      examStartDate: '2026-09-01',
      examEndDate: '2026-09-10',
    });
    expect(histSessRes.status).toBe(201);
    expect(histSessRes.body.examPolicyVersion).toBe(2);

    const v3Draft = await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions`).send({
      cloneFromVersionId: pubV2.body._id,
      summary: 'Bump to v3',
    });
    expect(v3Draft.status).toBe(201);
    expect(
      (await api.as(t.exam!).post(`/api/academics/exam-policies/${polId}/versions/${v3Draft.body._id}/publish`)).status,
    ).toBe(200);

    const pinnedSessAfter = await api.as(t.exam!).get(`/api/academics/exam-sessions/${histSessRes.body._id}`);
    expect(pinnedSessAfter.status).toBe(200);
    expect(pinnedSessAfter.body.examPolicyVersion).toBe(2);

    const polWithPins = await api.as(t.exam!).get(`/api/academics/exam-policies/${polId}`);
    expect(polWithPins.status).toBe(200);
    const v2PinCheck = polWithPins.body.versions.find((v: any) => v.version === 2);
    expect(v2PinCheck.status).toBe('superseded');
    expect(v2PinCheck.isReferencedBySession).toBe(true);
    expect(polWithPins.body.referencedSessions.some((s: any) => s.code === 'REG-HIST-PIN' && s.examPolicyVersion === 2)).toBe(true);

    // Supplementary policy cannot be assigned to improvement session unless allowImprovement=true
    const suppOnlyPol = await api.as(t.exam!).post('/api/academics/exam-policies').send({
      code: 'POL-SUPP-ONLY',
      name: 'Supplementary Only Policy',
      examType: 'supplementary',
      regulationId: fx.regulation._id,
      programmeId: fx.btech._id,
    });
    expect(suppOnlyPol.status).toBe(201);
    expect(suppOnlyPol.body.versions[0].allowImprovement).toBe(false);

    const compatImp = await api.as(t.exam!).get('/api/academics/exam-policies?compatibleExamType=improvement&excludeRetired=true');
    expect(compatImp.status).toBe(200);
    expect(compatImp.body.items.some((p: any) => p.code === 'POL-SUPP-ONLY')).toBe(false);

    expect(
      (await api.as(t.exam!).post('/api/academics/exam-sessions').send({
        code: 'IMP-BAD-SUPP',
        name: 'Invalid Improvement With Supp Only Policy',
        examType: 'improvement',
        academicYearId: fx.ay._id,
        regulationId: fx.regulation._id,
        examPolicyId: suppOnlyPol.body._id,
        registrationOpenAt: '2026-08-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-01',
        examEndDate: '2026-09-10',
      })).status,
    ).toBe(400);

    // Enabling allowImprovement explicitly allows assignment
    await api.as(t.exam!).put(`/api/academics/exam-policies/${suppOnlyPol.body._id}/versions/${suppOnlyPol.body.versions[0]._id}`).send({
      allowImprovement: true,
    });
    const impAllowed = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'IMP-OK-SUPP',
      name: 'Improvement With Explicit Supp Policy',
      examType: 'improvement',
      academicYearId: fx.ay._id,
      regulationId: fx.regulation._id,
      examPolicyId: suppOnlyPol.body._id,
      registrationOpenAt: '2026-08-01',
      registrationCloseAt: '2026-08-15',
      examStartDate: '2026-09-01',
      examEndDate: '2026-09-10',
    });
    expect(impAllowed.status).toBe(201);

    // Audit history is readable for ST-EXAM
    const hist = await api.as(t.exam!).get(`/api/academics/exam-policies/${polId}/history`);
    expect(hist.status).toBe(200);
    expect(hist.body.items.length).toBeGreaterThanOrEqual(3);
  });

  it('ExamSessions & Dashboard: enforces date/transition/duplicate/cross-college/HOD rules and serves live scoped metrics', async () => {
    const polList = await api.as(t.exam!).get('/api/academics/exam-policies?search=POL-DEMO-1');
    const regularPolicyId = polList.body.items[0]._id;

    // Cross-year semester mismatch -> 400
    const prevYear = await AcademicYear.create({
      collegeId: fx.collegeId,
      code: 'AY2023-24',
      label: '2023-24',
      startDate: new Date('2023-06-01'),
      endDate: new Date('2024-05-31'),
      isCurrent: false,
    });
    const prevYearSem = await Semester.create({
      collegeId: fx.collegeId,
      academicYearId: prevYear._id,
      number: 1,
      year: 2023,
      startDate: new Date('2023-07-01'),
      endDate: new Date('2023-12-15'),
      status: 'completed',
    });
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-sessions').send({
        code: 'SESS-BAD-SEM',
        name: 'Mismatched Year Sem',
        examType: 'regular',
        academicYearId: fx.ay._id,
        semesterIds: [prevYearSem._id],
        registrationOpenAt: '2026-08-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-01',
        examEndDate: '2026-09-10',
      })).status,
    ).toBe(400);

    // Incompatible regular policy assigned to mid session -> 400
    expect(
      (await api.as(t.hodCse!).post('/api/academics/exam-sessions').send({
        code: 'CSE-MID-BADPOL',
        name: 'CSE Mid Bad Policy',
        examType: 'mid',
        academicYearId: fx.ay._id,
        semesterIds: [fx.sem1._id],
        programmeIds: [fx.btech._id],
        regulationId: fx.regulation._id,
        examPolicyId: regularPolicyId,
        registrationOpenAt: '2026-08-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-01',
        examEndDate: '2026-09-10',
      })).status,
    ).toBe(400);

    const gtList = await api.as(t.exam!).get('/api/academics/exam-config/grade-templates?search=Standard');
    const midPol = await api.as(t.exam!).post('/api/academics/exam-policies').send({
      code: 'POL-MID-1',
      name: 'Mid Term Policy',
      examType: 'mid',
      regulationId: fx.regulation._id,
      programmeId: fx.btech._id,
      initialVersion: { gradeTemplateId: gtList.body.items[0]._id },
    });
    expect(midPol.status).toBe(201);
    const policyId = midPol.body._id;
    expect(
      (await api.as(t.exam!).post(`/api/academics/exam-policies/${policyId}/versions/${midPol.body.versions[0]._id}/publish`)).status,
    ).toBe(200);

    // Cross-college AcademicYear -> 400
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-sessions').send({
        code: 'SESS-CROSS',
        name: 'Cross College',
        examType: 'regular',
        academicYearId: otherAyId,
        registrationOpenAt: '2026-08-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-01',
        examEndDate: '2026-09-20',
      })).status,
    ).toBe(400);

    // Inverted registration dates -> 400
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-sessions').send({
        code: 'SESS-BADDATE',
        name: 'Bad Dates',
        examType: 'regular',
        academicYearId: fx.ay._id,
        registrationOpenAt: '2026-09-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-10',
        examEndDate: '2026-09-20',
      })).status,
    ).toBe(400);

    // Valid draft session (CSE department scoped by CSE HOD)
    const cseSess = await api.as(t.hodCse!).post('/api/academics/exam-sessions').send({
      code: 'CSE-MID-2026',
      name: 'CSE Mid Term 2026',
      examType: 'mid',
      academicYearId: fx.ay._id,
      semesterIds: [fx.sem1._id],
      programmeIds: [fx.btech._id],
      regulationId: fx.regulation._id,
      examPolicyId: policyId,
      registrationOpenAt: '2026-08-01',
      registrationCloseAt: '2026-08-15',
      examStartDate: '2026-09-01',
      examEndDate: '2026-09-10',
    });
    expect(cseSess.status).toBe(201);
    const cseSessId = cseSess.body._id;
    expect(cseSess.body.departmentIds).toEqual([String(fx.cse._id)]);

    // Duplicate code in same college -> 409
    expect(
      (await api.as(t.exam!).post('/api/academics/exam-sessions').send({
        code: 'CSE-MID-2026',
        name: 'Dup',
        examType: 'mid',
        academicYearId: fx.ay._id,
        registrationOpenAt: '2026-08-01',
        registrationCloseAt: '2026-08-15',
        examStartDate: '2026-09-01',
        examEndDate: '2026-09-10',
      })).status,
    ).toBe(409);

    // ECE HOD cannot read/edit/transition CSE-only session (403)
    expect((await api.as(t.hodEce!).get(`/api/academics/exam-sessions/${cseSessId}`)).status).toBe(403);
    expect((await api.as(t.hodEce!).put(`/api/academics/exam-sessions/${cseSessId}`).send({ name: 'Hijack' })).status).toBe(403);

    // Invalid jump transition draft -> completed rejected (409)
    expect(
      (await api.as(t.exam!).post(`/api/academics/exam-sessions/${cseSessId}/transition`).send({ targetStatus: 'completed' })).status,
    ).toBe(409);

    // Valid transition draft -> registration_open succeeds; then PUT draft edit blocked (409)
    expect(
      (await api.as(t.exam!).post(`/api/academics/exam-sessions/${cseSessId}/transition`).send({ targetStatus: 'registration_open' })).status,
    ).toBe(200);
    expect((await api.as(t.exam!).put(`/api/academics/exam-sessions/${cseSessId}`).send({ name: 'Edit Post Open' })).status).toBe(409);

    // Seed live registrations across CSE & ECE linked to a college-wide session and check Dashboard scoping
    const regSess = await ExamSession.create({
      collegeId: fx.collegeId,
      code: 'REG-2026-ALL',
      name: 'Regular All Depts',
      examType: 'regular',
      academicYearId: fx.ay._id,
      semesterIds: [fx.sem1._id],
      registrationOpenAt: new Date('2026-08-01'),
      registrationCloseAt: new Date('2026-08-20'),
      examStartDate: new Date('2026-10-01'),
      examEndDate: new Date('2026-10-20'),
      status: 'active',
    });
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      studentId: cseStudentId,
      courseOfferingId: offeringId,
      semesterId: fx.sem1._id,
      examType: 'regular',
      isEligible: true,
      feeClearanceStatus: 'cleared',
      attendanceClearance: true,
      status: 'approved',
      examSessionId: regSess._id,
    });
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      studentId: eceStudentId,
      courseOfferingId: offeringId,
      semesterId: fx.sem1._id,
      examType: 'regular',
      isEligible: false,
      feeClearanceStatus: 'pending',
      attendanceClearance: false,
      status: 'registered',
      examSessionId: regSess._id,
    });
    await ExamSchedule.create({
      collegeId: fx.collegeId,
      semesterId: fx.sem1._id,
      courseId,
      examType: 'regular',
      date: new Date(Date.now() + 7 * 86_400_000),
      startTime: '10:00',
      endTime: '13:00',
      venue: 'Hall 101',
      status: 'scheduled',
      examSessionId: regSess._id,
    });

    // College-wide Admin dashboard sees both registrations (2)
    const adminDash = await api.as(t.admin!).get('/api/academics/exams/dashboard');
    expect(adminDash.status).toBe(200);
    expect(adminDash.body.summary.totalRegistrations).toBe(2);
    expect(adminDash.body.summary.eligibleStudents).toBe(1);
    expect(adminDash.body.summary.ineligibleStudents).toBe(1);
    expect(adminDash.body.summary.upcomingExams).toBe(1);
    expect(adminDash.body.readiness.find((r: any) => r.key === 'seating_invigilation')?.available).toBe(true);
    expect(adminDash.body.readiness.find((r: any) => r.key === 'question_papers')?.available).toBe(false);

    // CSE HOD dashboard is narrowed to CSE student only (1 total, 1 eligible, 0 ineligible)
    const cseDash = await api.as(t.hodCse!).get('/api/academics/exams/dashboard');
    expect(cseDash.status).toBe(200);
    expect(cseDash.body.summary.registeredStudents).toBe(1);
    expect(cseDash.body.summary.totalRegistrations).toBe(1);
    expect(cseDash.body.summary.eligibleStudents).toBe(1);
    expect(cseDash.body.summary.ineligibleStudents).toBe(0);
    expect(cseDash.body.summary.expectedMarksCount).toBe(1);
    expect(cseDash.body.summary.pendingMarksEntry).toBe(1);
    expect(cseDash.body.summary.hallTicketDenominator).toBe(1);

    // Second registration for same CSE student verifies distinct student vs registration record denominators
    const c2 = await createTestCourse(fx.collegeId, { code: 'CS102', name: 'Algorithms', regulationId: String(fx.regulation._id), departmentId: String(fx.cse._id) });
    const off2 = await createTestCourseOffering(fx.collegeId, { courseId: String(c2._id), semesterId: String(fx.sem1._id), sectionId: String(fx.cseSection._id), facultyId: String((await Faculty.findOne({ collegeId: fx.collegeId }))!._id) });
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      studentId: cseStudentId,
      courseOfferingId: off2._id,
      semesterId: fx.sem1._id,
      examType: 'regular',
      isEligible: true,
      feeClearanceStatus: 'cleared',
      attendanceClearance: true,
      status: 'approved',
      examSessionId: regSess._id,
    });
    const cseDash2 = await api.as(t.hodCse!).get('/api/academics/exams/dashboard');
    expect(cseDash2.status).toBe(200);
    expect(cseDash2.body.summary.registeredStudents).toBe(1);
    expect(cseDash2.body.summary.totalRegistrations).toBe(2);
    expect(cseDash2.body.summary.eligibleStudents).toBe(1);
    expect(cseDash2.body.summary.eligibleRegistrations).toBe(2);
    expect(cseDash2.body.summary.expectedMarksCount).toBe(2);
    expect(cseDash2.body.summary.pendingMarksEntry).toBe(2);
    expect(cseDash2.body.summary.hallTicketDenominator).toBe(1);

    // Student blocked (403)
    expect((await api.as(studentToken).get('/api/academics/exams/dashboard')).status).toBe(403);
    expect((await api.as(studentToken).get('/api/academics/exam-sessions')).status).toBe(403);

    // Draft session deletion protection when a registration exists
    const draftDel = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'DRAFT-DEP-CHK',
      name: 'Draft Dep Check',
      examType: 'regular',
      academicYearId: fx.ay._id,
      registrationOpenAt: '2026-08-01',
      registrationCloseAt: '2026-08-15',
      examStartDate: '2026-09-01',
      examEndDate: '2026-09-10',
    });
    expect(draftDel.status).toBe(201);
    await ExamRegistration.create({
      collegeId: fx.collegeId,
      studentId: cseStudentId,
      courseOfferingId: offeringId,
      semesterId: fx.sem1._id,
      examType: 'regular',
      examSessionId: new Types.ObjectId(draftDel.body._id),
    });
    expect((await api.as(t.exam!).delete(`/api/academics/exam-sessions/${draftDel.body._id}`)).status).toBe(409);

    // Clean unused draft deletes 200
    const cleanDraft = await api.as(t.exam!).post('/api/academics/exam-sessions').send({
      code: 'DRAFT-CLEAN',
      name: 'Draft Clean',
      examType: 'regular',
      academicYearId: fx.ay._id,
      registrationOpenAt: '2026-08-01',
      registrationCloseAt: '2026-08-15',
      examStartDate: '2026-09-01',
      examEndDate: '2026-09-10',
    });
    expect((await api.as(t.exam!).delete(`/api/academics/exam-sessions/${cleanDraft.body._id}`)).status).toBe(200);
  });
});
