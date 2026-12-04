import { test, expect } from './fixtures/auth-fixture';
import {
  createSyntheticExamBase,
  postJson,
  selectOptionByValueOrText,
} from './utils/exam-test-factory';

async function setupPhase5Scenario() {
  const ctx = await createSyntheticExamBase('P5');
  const { principalApi, superApi, fixture } = ctx;

  // Enter marks as super_admin so Principal acts as independent maker-checker verifier
  await postJson(superApi, '/api/academics/exams/evaluation/marks/enter', {
    examSessionId: fixture.session._id,
    courseId: fixture.courseId,
    rows: [
      {
        studentId: fixture.students[0]!._id,
        markStatus: 'present',
        marksObtained: 84,
        remarks: 'Passing synthetic external marks',
      },
      {
        studentId: fixture.students[1]!._id,
        markStatus: 'present',
        marksObtained: 22,
        remarks: 'Backlog synthetic external marks awaiting preview/compute',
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

  // Complete full lifecycle for student[0] so published result + analytics histogram are populated;
  // leave student[1] ready for UI Dry-Run Preview & Compute verification.
  const targetStu1 = [fixture.students[0]!._id];
  await postJson(principalApi, '/api/academics/exams/results/compute', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    studentIds: targetStu1,
  });
  await postJson(principalApi, '/api/academics/exams/results/dept-verify', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    studentIds: targetStu1,
    remarks: 'Dept verification OK',
  });
  await postJson(principalApi, '/api/academics/exams/results/board-review', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    studentIds: targetStu1,
    boardDecision: 'Board approved synthetic test batch',
  });
  await postJson(principalApi, '/api/academics/exams/results/approve', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    studentIds: targetStu1,
    reason: 'E2E automated approval check',
  });
  await postJson(principalApi, '/api/academics/exams/results/publish', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    studentIds: targetStu1,
    reason: 'E2E automated publication check',
  });

  return ctx;
}

test.describe('Examination Branch — Phase 5 Results Management UI', () => {
  test('principal verifies Results Management workflow, Dry-Run Preview and Analytics Histogram without overflow', async ({
    page,
    loginAs,
  }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    const { fixture } = await setupPhase5Scenario();
    try {
      await loginAs('principal');

      await page.goto('/exams/results');
      await expect(page.getByRole('heading', { name: /Results Management/i })).toBeVisible({ timeout: 10_000 });
      await selectOptionByValueOrText(page, 0, fixture.session._id);

      // Verify published student result renders in the Workflow table with no horizontal overflow
      await expect(page.getByText(fixture.students[0]!.rollNumber).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.locator('table').getByText('published').first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(overflow).toBe(false);

      // Switch to Preview & Compute Engine tab and trigger Dry-Run Preview for uncomputed candidate
      await page.getByRole('button', { name: /Preview & Compute Engine/i }).click();
      await page.getByRole('button', { name: /Dry-Run Preview/i }).click();
      await expect(page.getByText(`EXPOL-${fixture.tag}`).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(fixture.students[1]!.rollNumber).first()).toBeVisible({ timeout: 10_000 });

      // Switch to Analytics & Distribution tab and verify Histogram & Published count
      await page.getByRole('button', { name: /Analytics & Distribution/i }).click();
      await expect(page.getByText(/SGPA Distribution Histogram/i)).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(fixture.students[0]!.rollNumber).first()).toBeVisible({ timeout: 10_000 });

      expect(pageErrors).toEqual([]);
      expect(serverErrors).toEqual([]);
    } finally {
      await fixture.dispose();
    }
  });
});
