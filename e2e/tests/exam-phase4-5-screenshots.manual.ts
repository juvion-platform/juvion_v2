import path from 'node:path';
import { test, expect } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:5173';

async function loginDemo(page: any, email: string, password: string) {
  await page.goto(`${BASE_URL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test.describe('Manual Local Demo — Phase 4 & 5 Screenshot Capture', () => {
  test('captures live Phase 4 & 5 screenshots against pre-seeded local demo DB', async ({ page }, testInfo) => {
    const outDir = process.env.E2E_SCREENSHOT_DIR || testInfo.outputPath();
    const saveShot = async (fileName: string, fullPage: boolean) => {
      const target = path.join(outDir, fileName);
      await page.screenshot({ path: target, fullPage });
      await testInfo.attach(fileName, { path: target, contentType: 'image/png' });
    };

    await loginDemo(page, 'principal@jit.edu.in', 'principal123');

    await page.goto(`${BASE_URL}/exams/question-papers`);
    await expect(page.getByRole('heading', { name: /Confidential Question Paper Vault/i })).toBeVisible();
    await expect(page.getByText(/Set A/).first()).toBeVisible({ timeout: 10_000 });
    await saveShot('24-phase4-question-papers.png', true);

    await page.goto(`${BASE_URL}/exams/evaluation`);
    await expect(page.getByRole('heading', { name: /Evaluation, Dummy Coding & Marks Governance/i })).toBeVisible();
    await expect(page.getByText(/SCR-/).first()).toBeVisible({ timeout: 10_000 });
    await saveShot('25-phase4-evaluation-scripts.png', true);

    await page.getByRole('button', { name: /Evaluator Bundles/i }).click();
    await expect(page.getByText(/BND-/).first()).toBeVisible({ timeout: 10_000 });
    await saveShot('26-phase4-evaluator-bundles.png', true);

    await page.getByRole('button', { name: /Verify, Moderate & Lock/i }).click();
    await expect(page.getByRole('button', { name: /Unlock \/ Correct/i }).first()).toBeVisible({ timeout: 10_000 });
    await saveShot('27-phase4-marks-governance.png', true);

    await page.goto(`${BASE_URL}/exams/results`);
    await expect(page.getByRole('heading', { name: /Results Management/i })).toBeVisible();
    await expect(page.locator('table').getByText('published').first()).toBeVisible({ timeout: 10_000 });
    await saveShot('29-phase5-results-workflow.png', false);

    await page.getByRole('button', { name: /Preview & Compute Engine/i }).click();
    await page.getByRole('button', { name: /Dry-Run Preview/i }).click();
    await expect(page.getByText(/Policy:/i).first()).toBeVisible({ timeout: 10_000 });
    await saveShot('30-phase5-preview-compute.png', false);

    await page.getByRole('button', { name: /Analytics & Distribution/i }).click();
    await expect(page.getByText(/SGPA Distribution Histogram/i)).toBeVisible();
    await saveShot('31-phase5-results-analytics.png', false);

    await loginDemo(page, 'faculty.cse@jit.edu.in', 'faculty123');
    await page.goto(`${BASE_URL}/academics/exam-duties`);
    await expect(page.getByRole('heading', { name: /Assigned Confidential Question Papers/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Assigned Evaluation Bundles & Anonymous Scripts/i })).toBeVisible();
    await saveShot('28-phase4-faculty-scoped-duties.png', true);
  });
});
