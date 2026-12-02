import { test, expect } from '@playwright/test';

const PORTAL = 'http://localhost:5173';

async function loginAs(page: any, email: string, password: string) {
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await page.waitForURL((url: URL) => !url.pathname.includes('/login'), { timeout: 15_000 });
}

test.describe('Examination Branch — Phase 3 Operations & Scoped Faculty UI', () => {
  test('principal can operate Centres & Seating, Invigilation, Hall Tickets, and Exam-Day Operations with live demo data', async ({ page }) => {
    await loginAs(page, 'principal@jit.edu.in', 'principal123');

    for (const [path, heading] of [
      ['/exams/seating', /Centres & Seating Plans/i],
      ['/exams/invigilation', /Invigilation & Faculty Duties/i],
      ['/exams/hall-tickets', /Hall Tickets/i],
      ['/exams/operations', /Exam-Day Operations/i],
    ] as const) {
      await page.goto(`${PORTAL}${path}`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    }

    // Hall Tickets page shows real issued tickets for EX-DEMO-2026S1-REG + QR verifier modal
    await page.goto(`${PORTAL}/exams/hall-tickets`);
    await page.waitForLoadState('networkidle');
    const sessionSelect = page.locator('select').first();
    const regOpt = await sessionSelect.locator('option', { hasText: 'EX-DEMO-2026S1-REG' }).getAttribute('value');
    if (regOpt) await sessionSelect.selectOption(regOpt);
    await expect(page.getByText(/HT-/).first()).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /Verify QR Token/i }).click();
    await expect(page.getByText(/Public QR Token Verifier/i)).toBeVisible();
  });

  test('faculty sees narrow /academics/exam-duties outside exam branch and is blocked from /exams/* admin pages', async ({ page }) => {
    await loginAs(page, 'faculty.cse@jit.edu.in', 'faculty123');

    // Exam Branch routes blocked
    await page.goto(`${PORTAL}/exams/hall-tickets`);
    await expect(page).not.toHaveURL(/\/exams\/hall-tickets/);

    // Scoped faculty duties entry accessible cleanly
    await page.goto(`${PORTAL}/academics/exam-duties`);
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: /My Examination Duties/i })).toBeVisible();
  });
});
