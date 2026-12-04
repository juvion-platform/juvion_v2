import { test, expect } from './fixtures/auth-fixture';
import {
  createSyntheticExamBase,
  getJson,
  loginWithCredentials,
  postJson,
  selectOptionByValueOrText,
  syntheticPdfBuffer,
} from './utils/exam-test-factory';

async function setupPhase4Scenario() {
  const ctx = await createSyntheticExamBase('P4');
  const { principalApi, facultyApi, fixture } = ctx;
  const qpTitle = `Synthetic Paper ${fixture.tag} — Set A`;
  const bundleCode = `BND-${fixture.tag}`;

  // 1. Register faculty as an approved Evaluator linked by personId + email
  const evaluator = await postJson(principalApi, '/api/academics/exam-config/evaluators', {
    kind: 'internal',
    personId: fixture.faculty.personId,
    name: fixture.faculty.name,
    email: fixture.faculty.email,
    subjectsApproved: [fixture.courseCode],
    honorariumPerScript: 75,
    status: 'active',
  });

  // 2. Create a separate course for QP Setting so assigning the same faculty to QP Set A (course B)
  //    and Blind Evaluation Bundle (fixture.courseId) respects conflict-of-interest separation.
  const qpCourse = await postJson(principalApi, '/api/academics/courses', {
    code: `QP${fixture.courseCode.slice(-5)}`,
    name: `Paper Setter Subject ${fixture.tag}`,
    regulationId: fixture.regulationId,
    departmentId: fixture.departmentId,
    credits: 3,
    type: 'theory',
  });

  // 3. Create Confidential Question Paper Set A assigned to synthetic faculty setter
  const qp = await postJson(principalApi, '/api/academics/exams/question-papers', {
    examSessionId: fixture.session._id,
    courseId: String(qpCourse._id),
    semesterId: fixture.semesterId,
    title: qpTitle,
    setCode: 'A',
    maxMarks: 100,
    durationMinutes: 180,
    setterEvaluatorId: String(evaluator._id),
    setterFacultyId: fixture.faculty.facultyId,
    setterUserId: fixture.faculty.userId,
    setterName: fixture.faculty.name,
  });

  // Upload encrypted PDF bytes directly as assigned faculty setter
  const uploadRes = await facultyApi.api.post(`/api/academics/exams/question-papers/${qp._id}/upload`, {
    headers: facultyApi.headers,
    multipart: {
      file: {
        name: `qp-${fixture.tag}.pdf`,
        mimeType: 'application/pdf',
        buffer: syntheticPdfBuffer(`QP ${fixture.tag}`),
      },
    },
  });
  expect(uploadRes.ok(), `QP upload: ${uploadRes.status()}`).toBeTruthy();
  await postJson(facultyApi, `/api/academics/exams/question-papers/${qp._id}/submit`, {
    remarks: 'Ready for scrutiny review',
  });

  // 3. Generate blind dummy scripts and allocate bundle to synthetic faculty evaluator
  await postJson(principalApi, '/api/academics/exams/evaluation/scripts/generate', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
  });
  await postJson(principalApi, '/api/academics/exams/evaluation/allocations', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
    evaluatorId: String(evaluator._id),
    bundleCode,
    maxScripts: 10,
    workloadCap: 100,
  });

  // 4. Faculty enters marks on masked dummy script; Principal verifies, moderates & locks (maker != checker)
  const myScripts = await getJson<{ items?: any[] }>(facultyApi, '/api/academics/exams/evaluation/my-scripts', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
  });
  const firstScript = myScripts.items?.[0];
  expect(firstScript?.dummyCode, 'Masked dummyCode assigned to evaluator').toBeTruthy();

  await postJson(facultyApi, '/api/academics/exams/evaluation/marks/enter', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
    rows: [
      {
        scriptId: String(firstScript._id),
        markStatus: 'present',
        marksObtained: 68,
        remarks: 'Initial blind script evaluation',
      },
    ],
  });

  await postJson(principalApi, '/api/academics/exams/evaluation/marks/verify', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
  });
  await postJson(principalApi, '/api/academics/exams/evaluation/marks/lock', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
  });

  return { fixture, qpTitle, bundleCode, dummyCode: String(firstScript.dummyCode) };
}

test.describe('Examination Branch — Phase 4 Question Papers & Evaluation UI', () => {
  test('principal verifies Question Papers Vault & Evaluation Governance UI', async ({ page, loginAs }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    const { fixture, qpTitle, bundleCode } = await setupPhase4Scenario();
    try {
      await loginAs('principal');

      await page.goto('/exams/question-papers');
      await expect(page.getByRole('heading', { name: /Confidential Question Paper Vault/i })).toBeVisible({ timeout: 10_000 });
      await selectOptionByValueOrText(page, 0, fixture.session._id);
      await expect(page.getByText(qpTitle).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(/Set A/).first()).toBeVisible();

      await page.goto('/exams/evaluation');
      await expect(page.getByRole('heading', { name: /Evaluation, Dummy Coding & Marks Governance/i })).toBeVisible({
        timeout: 10_000,
      });
      await selectOptionByValueOrText(page, 0, fixture.session._id);
      await selectOptionByValueOrText(page, 1, fixture.courseId);
      await expect(page.getByText(/SCR-/).first()).toBeVisible({ timeout: 10_000 });

      await page.getByRole('button', { name: /Evaluator Bundles/i }).click();
      await expect(page.getByText(bundleCode).first()).toBeVisible({ timeout: 10_000 });

      await page.getByRole('button', { name: /Verify, Moderate & Lock/i }).click();
      await expect(page.getByRole('button', { name: /Unlock \/ Correct/i }).first()).toBeVisible({ timeout: 10_000 });

      expect(pageErrors).toEqual([]);
      expect(serverErrors).toEqual([]);
    } finally {
      await fixture.dispose();
    }
  });

  test('faculty accesses scoped Assigned Question Papers & Masked Scripts without student PII outside /exams/*', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const { fixture, qpTitle, bundleCode, dummyCode } = await setupPhase4Scenario();
    try {
      await loginWithCredentials(page, fixture.faculty.email, fixture.faculty.password);

      await page.goto('/exams/question-papers');
      await expect(page).not.toHaveURL(/\/exams\/question-papers/);

      await page.goto('/academics/exam-duties');
      await expect(page.getByRole('heading', { name: /Assigned Confidential Question Papers/i })).toBeVisible({
        timeout: 10_000,
      });
      await expect(page.getByText(qpTitle).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole('heading', { name: /Assigned Evaluation Bundles & Anonymous Scripts/i })).toBeVisible();
      await expect(page.getByText(bundleCode).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(dummyCode).first()).toBeVisible({ timeout: 10_000 });

      // Anonymous script identity protection: student names & roll numbers must never render for evaluator
      for (const stu of fixture.students) {
        await expect(page.getByText(stu.name)).toHaveCount(0);
        await expect(page.getByText(stu.rollNumber)).toHaveCount(0);
      }

      expect(pageErrors).toEqual([]);
    } finally {
      await fixture.dispose();
    }
  });
});
