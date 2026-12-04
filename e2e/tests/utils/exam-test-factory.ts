import { expect, request as apiRequest, type APIRequestContext, type Page } from '@playwright/test';
import { E2E_TEST_PASSWORD, TEST_USERS, type E2ERole } from './test-users';

const BACKEND_URL = process.env.E2E_BACKEND_URL || 'http://localhost:3003';

export interface ApiClient {
  api: APIRequestContext;
  headers: Record<string, string>;
  collegeId: string;
  userId?: string;
}

export interface SyntheticExamFixture {
  tag: string;
  academicYearId: string;
  departmentId: string;
  regulationId: string;
  programmeId: string;
  branchId: string;
  batchId: string;
  semesterId: string;
  sectionId: string;
  courseId: string;
  courseCode: string;
  courseOfferingId: string;
  faculty: {
    facultyId: string;
    personId: string;
    userId: string;
    email: string;
    password: string;
    name: string;
  };
  helperFacultyId: string;
  students: Array<{
    _id: string;
    rollNumber: string;
    name: string;
  }>;
  gradeTemplateId: string;
  rooms: Array<{ _id: string; code: string; name: string }>;
  policyId: string;
  session: {
    _id: string;
    code: string;
    name: string;
    examStartDate: string;
    examEndDate: string;
  };
  registrations: Array<{ _id: string; studentId: string }>;
  dispose: () => Promise<void>;
}

function uniqueTag(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const ts = Date.now().toString(36).slice(-5).toUpperCase();
  return `${prefix}-${ts}${rand}`;
}

function uniquePhone(): string {
  const tail = Math.floor(10_000_000 + Math.random() * 89_999_999);
  return `98${tail}`;
}

function isoDateOffset(days: number): string {
  const d = new Date();
  d.setUTCHours(12, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function apiLogin(
  email: string,
  password: string,
  collegeIdOverride?: string,
): Promise<ApiClient> {
  const api = await apiRequest.newContext({ baseURL: BACKEND_URL, timeout: 30_000 });
  const res = await api.post('/api/auth/login', { data: { email, password } });
  if (!res.ok()) {
    throw new Error(`API login failed for ${email}: ${res.status()} ${await res.text()}`);
  }
  const body = (await res.json()) as { token: string; collegeId?: string; user?: { _id?: string; collegeId?: string } };
  const collegeId = collegeIdOverride || body.collegeId || body.user?.collegeId || process.env.DEV_COLLEGE_ID || '000000000000000000000001';
  return {
    api,
    collegeId,
    userId: body.user?._id,
    headers: {
      Authorization: `Bearer ${body.token}`,
      'x-college-id': collegeId,
    },
  };
}

export async function apiAsRole(role: E2ERole, collegeIdOverride?: string): Promise<ApiClient> {
  const user = TEST_USERS[role];
  return apiLogin(user.email, user.password, collegeIdOverride);
}

export async function loginWithCredentials(
  page: Page,
  email: string,
  password: string,
  expectedLandingUrl: string | RegExp = '/',
): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).toHaveURL(expectedLandingUrl, { timeout: 15_000 });
}

export async function postJson<T = any>(
  client: ApiClient,
  url: string,
  data?: unknown,
): Promise<T> {
  const res = await client.api.post(url, {
    headers: client.headers,
    ...(data !== undefined ? { data } : {}),
  });
  if (!res.ok()) {
    throw new Error(`POST ${url} failed (${res.status()}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export async function getJson<T = any>(
  client: ApiClient,
  url: string,
  params?: Record<string, string | number>,
): Promise<T> {
  const res = await client.api.get(url, {
    headers: client.headers,
    ...(params ? { params } : {}),
  });
  if (!res.ok()) {
    throw new Error(`GET ${url} failed (${res.status()}): ${await res.text()}`);
  }
  return (await res.json()) as T;
}

export async function createSyntheticExamBase(phasePrefix: string): Promise<{
  principalApi: ApiClient;
  superApi: ApiClient;
  facultyApi: ApiClient;
  fixture: SyntheticExamFixture;
}> {
  const tag = uniqueTag(phasePrefix);
  const principalApi = await apiAsRole('principal');
  const superApi = await apiAsRole('super_admin', principalApi.collegeId);

  // 1. Isolated Academic Year (isCurrent: false so seed-e2e-users E2E-AY remains sole current AY) & CSE Department
  const academicYear = await postJson(principalApi, '/api/academics/academic-years', {
    code: `AY-${tag}`,
    label: `Academic Year ${tag}`,
    startDate: '2025-06-01',
    endDate: '2026-05-31',
    isCurrent: false,
  });

  const deptList = await getJson<{ items?: any[] }>(principalApi, '/api/academics/departments', { limit: 50 });
  const existingDept = (deptList.items ?? []).find((d: any) => d.code === 'E2E-CSE') ?? (deptList.items ?? [])[0];
  const department =
    existingDept ??
    (await postJson(principalApi, '/api/academics/departments', {
      code: `DEPT-${tag}`,
      name: `Department ${tag}`,
    }));

  // 2. Isolated Regulation, Programme, Branch, Batch, Semester, Section, Course
  const regulation = await postJson(principalApi, '/api/academics/regulations', {
    code: `REG-${tag}`,
    name: `Regulation ${tag}`,
    effectiveFromYear: 2025,
    totalCredits: 160,
    maxYears: 8,
  });

  const programme = await postJson(principalApi, '/api/academics/programmes', {
    code: `PRG-${tag}`,
    name: `B.Tech ${tag}`,
    level: 'UG',
    durationYears: 4,
    regulationId: String(regulation._id),
  });

  const branch = await postJson(principalApi, '/api/academics/branches', {
    code: `BR-${tag}`,
    name: `CSE ${tag}`,
    programmeId: String(programme._id),
    departmentId: String(department._id),
    intake: 60,
  });

  const batch = await postJson(principalApi, '/api/academics/batches', {
    code: `BCH-${tag}`,
    name: `Batch ${tag}`,
    admissionYear: 2025,
    programmeId: String(programme._id),
    regulationId: String(regulation._id),
  });

  const semester = await postJson(principalApi, '/api/academics/semesters', {
    academicYearId: String(academicYear._id),
    number: 1,
    year: 1,
    startDate: '2025-06-01',
    endDate: '2026-05-31',
    status: 'active',
  });

  const section = await postJson(principalApi, '/api/academics/sections', {
    name: `SEC-${tag}`,
    branchId: String(branch._id),
    batchId: String(batch._id),
    year: 1,
    semester: 1,
    capacity: 60,
  });

  const courseCode = `CS${tag.replace(/[^A-Z0-9]/g, '').slice(-6)}`;
  const course = await postJson(principalApi, '/api/academics/courses', {
    code: courseCode,
    name: `Algorithms & Systems ${tag}`,
    regulationId: String(regulation._id),
    departmentId: String(department._id),
    credits: 4,
    type: 'theory',
  });

  // 3. Dedicated Faculty User (role: 'faculty', F-FAC) + Helper Course Instructor
  const facultyEmail = `e2e_fac_${tag.toLowerCase()}@juvion.test`;
  const facultyPassword = E2E_TEST_PASSWORD;
  const facultyName = `Dr. Synthetic Faculty ${tag}`;
  const fac1 = await postJson(principalApi, '/api/people/faculty', {
    name: facultyName,
    phone: uniquePhone(),
    email: facultyEmail,
    employeeCode: `EMP-${tag}`,
    designation: 'Assistant Professor',
    departmentId: String(department._id),
    contractType: 'regular',
    status: 'active',
  });
  const fac1PersonId = String(fac1.personId?._id ?? fac1.personId);

  const fac1User = await postJson(principalApi, '/api/platform/users', {
    email: facultyEmail,
    password: facultyPassword,
    name: facultyName,
    personas: ['F-FAC'],
    personId: fac1PersonId,
    isActive: true,
  });
  const facultyApi = await apiLogin(facultyEmail, facultyPassword, principalApi.collegeId);

  const helperFac = await postJson(principalApi, '/api/people/faculty', {
    name: `Prof. Helper ${tag}`,
    phone: uniquePhone(),
    email: `e2e_helper_${tag.toLowerCase()}@juvion.test`,
    employeeCode: `HLP-${tag}`,
    designation: 'Professor',
    departmentId: String(department._id),
    contractType: 'regular',
    status: 'active',
  });

  // Assign helper faculty as offering instructor so fac1 can serve cleanly as confidential evaluator / setter
  const courseOffering = await postJson(principalApi, '/api/academics/offerings', {
    courseId: String(course._id),
    semesterId: String(semester._id),
    sectionId: String(section._id),
    facultyId: String(helperFac._id),
    maxEnrollment: 60,
  });

  // 4. Two Students + Enrollments + 100% Factual Attendance Summary for Eligibility
  const attSession = await postJson(principalApi, '/api/academics/attendance-sessions', {
    courseOfferingId: String(courseOffering._id),
    date: '2025-09-01',
    period: 1,
    facultyId: String(helperFac._id),
    topicCovered: 'Orientation & Unit 1',
    status: 'closed',
  });

  const students: Array<{ _id: string; rollNumber: string; name: string }> = [];
  for (let i = 1; i <= 2; i += 1) {
    const rollNumber = `25E2E${tag.replace(/[^A-Z0-9]/g, '').slice(-5)}${i}`;
    const stuName = `E2E Candidate ${i} ${tag}`;
    const stu = await postJson(principalApi, '/api/people/students', {
      name: stuName,
      phone: uniquePhone(),
      email: `e2e_stu_${i}_${tag.toLowerCase()}@juvion.test`,
      admissionYear: 2025,
      rollNumber,
      programmeId: String(programme._id),
      branchId: String(branch._id),
      regulationId: String(regulation._id),
      batchId: String(batch._id),
      status: 'active',
    });
    await postJson(principalApi, '/api/academics/enrollments', {
      studentId: String(stu._id),
      courseOfferingId: String(courseOffering._id),
      semesterId: String(semester._id),
      status: 'enrolled',
    });
    await postJson(principalApi, '/api/academics/attendance-records', {
      sessionId: String(attSession._id),
      studentId: String(stu._id),
      status: 'present',
      markedBy: String(helperFac._id),
    });
    await postJson(principalApi, '/api/academics/attendance/compute-summary', {
      studentId: String(stu._id),
      courseOfferingId: String(courseOffering._id),
    });
    students.push({ _id: String(stu._id), rollNumber, name: stuName });
  }

  // 5. Grade Template, Exam Rooms, Published Exam Policy & Open Exam Session
  const gradeTemplate = await postJson(principalApi, '/api/academics/exam-config/grade-templates', {
    name: `E2E 10-Pt Scale ${tag}`,
    scheme: 'absolute',
    basis: 'percentage',
    regulationId: String(regulation._id),
    programmeId: String(programme._id),
    status: 'active',
    bands: [
      { letter: 'O', minValue: 90, gradePoint: 10, remark: 'Outstanding' },
      { letter: 'A+', minValue: 80, gradePoint: 9, remark: 'Excellent' },
      { letter: 'A', minValue: 70, gradePoint: 8, remark: 'Very Good' },
      { letter: 'B+', minValue: 60, gradePoint: 7, remark: 'Good' },
      { letter: 'B', minValue: 50, gradePoint: 6, remark: 'Above Average' },
      { letter: 'C', minValue: 40, gradePoint: 5, remark: 'Pass' },
      { letter: 'F', minValue: 0, gradePoint: 0, remark: 'Fail' },
    ],
  });

  const room1 = await postJson(principalApi, '/api/academics/exam-config/rooms', {
    code: `RM-${tag}-1`,
    name: `E2E Exam Hall 1 ${tag}`,
    building: 'Main Academic Block',
    floor: 1,
    capacity: 30,
    layout: { rows: 5, cols: 6 },
    approvedFor: ['regular', 'supplementary', 'improvement'],
    status: 'active',
  });

  const policy = await postJson(principalApi, '/api/academics/exam-policies', {
    code: `EXPOL-${tag}`,
    name: `E2E Exam Policy ${tag}`,
    regulationId: String(regulation._id),
    programmeId: String(programme._id),
    departmentId: String(department._id),
    examType: 'regular',
    initialVersion: {
      gradeTemplateId: String(gradeTemplate._id),
      maxMarks: 100,
      internalWeightage: 0,
      externalWeightage: 100,
      practicalWeightage: 0,
      internalMinPercent: 0,
      externalMinPercent: 35,
      overallMinPercent: 40,
      attendanceThreshold: 75,
      condonationThreshold: 65,
      feeClearanceRequired: false,
      academicEligibilityRequired: false,
      graceMarksEnabled: true,
      maxGraceMarks: 10,
      moderationEnabled: true,
      maxModerationPercent: 10,
      approvalHierarchy: ['dept_verification', 'board_review', 'principal_approval', 'published'],
    },
  });

  const policyVersionId = String(policy.activeDraftVersionId ?? policy.versions?.[0]?._id ?? policy.currentPublishedVersionId);
  await postJson(principalApi, `/api/academics/exam-policies/${policy._id}/versions/${policyVersionId}/publish`);

  const regOpen = isoDateOffset(-1);
  const examStart = isoDateOffset(2);
  const regClose = isoDateOffset(15);
  const examEnd = isoDateOffset(20);

  const session = await postJson(principalApi, '/api/academics/exam-sessions', {
    code: `EX-${tag}`,
    name: `E2E Regular Session ${tag}`,
    examType: 'regular',
    academicYearId: String(academicYear._id),
    semesterIds: [String(semester._id)],
    programmeIds: [String(programme._id)],
    departmentIds: [String(department._id)],
    regulationId: String(regulation._id),
    examPolicyId: String(policy._id),
    registrationOpenAt: regOpen,
    registrationCloseAt: regClose,
    examStartDate: examStart,
    examEndDate: examEnd,
  });

  await postJson(principalApi, `/api/academics/exam-sessions/${session._id}/transition`, {
    targetStatus: 'registration_open',
    reason: 'Open E2E synthetic exam session',
  });

  // 6. Commit cohort registrations, evaluate eligibility, and approve both registrations
  await postJson(principalApi, '/api/academics/exams/registrations/commit', {
    examSessionId: String(session._id),
    mode: 'cohort',
    programmeId: String(programme._id),
    semesterId: String(semester._id),
  });

  await postJson(principalApi, '/api/academics/exams/eligibility/verify', {
    examSessionId: String(session._id),
  });

  const regList = await getJson<{ items?: any[] }>(principalApi, '/api/academics/exams/registrations', {
    examSessionId: String(session._id),
    limit: 50,
  });
  const registrations: Array<{ _id: string; studentId: string }> = [];
  for (const r of regList.items ?? []) {
    await postJson(principalApi, `/api/academics/exams/registrations/${r._id}/transition`, {
      action: 'approve',
      reason: 'E2E synthetic approval',
    });
    registrations.push({
      _id: String(r._id),
      studentId: String(r.studentId?._id ?? r.studentId),
    });
  }

  return {
    principalApi,
    superApi,
    facultyApi,
    fixture: {
      tag,
      academicYearId: String(academicYear._id),
      departmentId: String(department._id),
      regulationId: String(regulation._id),
      programmeId: String(programme._id),
      branchId: String(branch._id),
      batchId: String(batch._id),
      semesterId: String(semester._id),
      sectionId: String(section._id),
      courseId: String(course._id),
      courseCode,
      courseOfferingId: String(courseOffering._id),
      faculty: {
        facultyId: String(fac1._id),
        personId: fac1PersonId,
        userId: String(fac1User._id),
        email: facultyEmail,
        password: facultyPassword,
        name: facultyName,
      },
      helperFacultyId: String(helperFac._id),
      students,
      gradeTemplateId: String(gradeTemplate._id),
      rooms: [{ _id: String(room1._id), code: room1.code, name: room1.name }],
      policyId: String(policy._id),
      session: {
        _id: String(session._id),
        code: session.code,
        name: session.name,
        examStartDate: examStart,
        examEndDate: examEnd,
      },
      registrations,
      dispose: async () => {
        await Promise.all([
          principalApi.api.dispose(),
          superApi.api.dispose(),
          facultyApi.api.dispose(),
        ]);
      },
    },
  };
}

export async function selectOptionByValueOrText(
  page: Page,
  selectIndex: number,
  value: string,
): Promise<void> {
  const select = page.locator('select').nth(selectIndex);
  await expect(select).toBeVisible({ timeout: 10_000 });
  await expect(select.locator(`option[value="${value}"]`)).toHaveCount(1, { timeout: 10_000 });
  await select.selectOption(value);
}

export function syntheticPdfBuffer(label: string): Buffer {
  return Buffer.from(
    `%PDF-1.4\n% ${label}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'utf-8',
  );
}
