import { test, expect } from './fixtures/auth-fixture';

test.describe('Examination Branch — Phase 1 UI & RBAC', () => {
  test('AC7.1 sidebar and /exams/* routes are hidden and blocked for Registrar (read-only academics)', async ({ page, loginAs }) => {
    await loginAs('registrar');
    await expect(page.getByRole('button', { name: 'Examination Branch' })).toHaveCount(0);

    await page.goto('/exams/overview');
    await expect(page).toHaveURL(/\/$/);
  });

  test('principal can navigate Overview, Sessions, Policies, and Configuration without raw JSON editors', async ({ page, loginAs }) => {
    await loginAs('principal');

    const examSidebar = page.getByRole('button', { name: 'Examination Branch' });
    await expect(examSidebar).toBeVisible();
    await examSidebar.click();

    // 1. Overview Dashboard
    await expect(page).toHaveURL(/\/exams\/overview/);
    await expect(page.getByRole('heading', { name: /examination branch overview/i })).toBeVisible();
    await expect(page.getByText('Examination Readiness')).toBeVisible();

    // 2. Examination Sessions
    await page.getByRole('link', { name: 'Examination Sessions' }).click();
    await expect(page).toHaveURL(/\/exams\/sessions/);
    await expect(page.getByRole('heading', { name: /examination sessions/i })).toBeVisible();
    await page.getByRole('button', { name: /create session/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel('Academic Year *').or(page.locator('select').first())).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // 3. Examination Policies (9-section editor, no raw JSON)
    await page.getByRole('link', { name: 'Examination Policies' }).click();
    await expect(page).toHaveURL(/\/exams\/policies/);
    await expect(page.getByRole('heading', { name: /examination policies/i })).toBeVisible();
    await page.getByRole('button', { name: /create policy/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // 4. Configuration (structured forms, singular modal title, Grade Bands column headings, no raw JSON)
    await page.getByRole('link', { name: 'Configuration' }).click();
    await expect(page).toHaveURL(/\/exams\/configuration/);
    await expect(page.getByRole('heading', { name: /^exam configuration$/i })).toBeVisible();
    await page.getByText('Grade Templates', { exact: true }).click();
    await expect(page).toHaveURL(/\/exams\/configuration\/grade-templates/);
    await page.getByRole('button', { name: /^new$/i }).click();
    await expect(page.getByRole('heading', { name: /^New Grade Template$/ })).toBeVisible();
    await expect(page.getByText('Grade Bands', { exact: true })).toBeVisible();
    await expect(page.getByText('Grade', { exact: true })).toBeVisible();
    await expect(page.getByText(/Minimum Marks/)).toBeVisible();
    await expect(page.getByText('Grade Points', { exact: true })).toBeVisible();
    await expect(page.getByText('Description', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/phase a — json editor/i)).toHaveCount(0);
  });
});
