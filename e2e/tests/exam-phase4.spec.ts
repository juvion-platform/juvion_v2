import { test, expect } from '@playwright/test';

const PORTAL = 'http://localhost:5173';
const SHOT_DIR = 'C:/Users/Raghu Ram/.gemini/antigravity/brain/99fe57e8-62a4-4df4-9cb1-df0c953fe95b/screenshots';

async function loginAs(page: any, email: string, password: string) {
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test.describe('Examination Branch — Phase 4 Question Papers & Evaluation UI', () => {
  test('principal verifies live Phase 4 Overview, Question Papers Vault & Evaluation Governance UI', async ({ page }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await loginAs(page, 'principal@jit.edu.in', 'principal123');

    await page.goto(`${PORTAL}/exams/question-papers`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: /Confidential Question Paper Vault/i })).toBeVisible();
    await expect(page.getByText(/Set A/).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/24-phase4-question-papers.png`, fullPage: true });

    await page.goto(`${PORTAL}/exams/evaluation`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: /Evaluation, Dummy Coding & Marks Governance/i })).toBeVisible();
    await expect(page.getByText(/SCR-/).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/25-phase4-evaluation-scripts.png`, fullPage: true });

    await page.getByRole('button', { name: /Evaluator Bundles/i }).click();
    await expect(page.getByText(/BND-/).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/26-phase4-evaluator-bundles.png`, fullPage: true });

    await page.getByRole('button', { name: /Verify, Moderate & Lock/i }).click();
    await expect(page.getByRole('button', { name: /Unlock \/ Correct/i }).first()).toBeVisible({ timeout: 10_000 });
    await page.screenshot({ path: `${SHOT_DIR}/27-phase4-marks-governance.png`, fullPage: true });

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });

  test('faculty accesses scoped Assigned Question Papers & Masked Scripts outside /exams/*', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await loginAs(page, 'faculty.cse@jit.edu.in', 'faculty123');
    await page.goto(`${PORTAL}/exams/question-papers`);
    await expect(page).not.toHaveURL(/\/exams\/question-papers/);

    await page.goto(`${PORTAL}/academics/exam-duties`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: /Assigned Confidential Question Papers/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Assigned Evaluation Bundles & Anonymous Scripts/i })).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/28-phase4-faculty-scoped-duties.png`, fullPage: true });

    expect(pageErrors).toEqual([]);
  });
});
