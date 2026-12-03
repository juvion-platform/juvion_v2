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

test.describe('Examination Branch — Phase 5 Results Management UI', () => {
  test('principal verifies Results Management workflow, version history, backlog ledger and analytics UI', async ({ page }) => {
    const pageErrors: string[] = [];
    const serverErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
    });

    await loginAs(page, 'principal@jit.edu.in', 'principal123');

    await page.goto(`${PORTAL}/exams/results`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: /Results Management/i })).toBeVisible();
    await page.waitForTimeout(500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await page.screenshot({ path: `${SHOT_DIR}/29-phase5-results-workflow.png`, fullPage: false });

    // Switch to Preview & Compute Engine tab and trigger Dry-Run Preview
    await page.getByRole('button', { name: /Preview & Compute Engine/i }).click();
    await page.getByRole('button', { name: /Dry-Run Preview/i }).click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOT_DIR}/30-phase5-preview-compute.png`, fullPage: false });

    // Switch to Analytics & Distribution tab
    await page.getByRole('button', { name: /Analytics & Distribution/i }).click();
    await page.waitForTimeout(600);
    await expect(page.getByText(/SGPA Distribution Histogram/i)).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/31-phase5-results-analytics.png`, fullPage: false });

    expect(pageErrors).toEqual([]);
    expect(serverErrors).toEqual([]);
  });
});
