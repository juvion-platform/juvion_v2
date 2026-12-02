import { test, expect } from './fixtures/auth-fixture';

test.describe('Examination Branch — Phase 2 Operations UI', () => {
  test('principal can navigate Notifications, Registrations, Eligibility & Condonation, Exam Fees, and Timetables', async ({ page, loginAs }) => {
    await loginAs('principal');

    const examSidebar = page.getByRole('button', { name: 'Examination Branch' });
    await expect(examSidebar).toBeVisible();
    await examSidebar.click();

    await page.getByRole('link', { name: 'Notifications' }).click();
    await expect(page).toHaveURL(/\/exams\/notifications/);
    await expect(page.getByRole('heading', { name: /examination notifications/i })).toBeVisible();

    await page.getByRole('link', { name: 'Registrations' }).click();
    await expect(page).toHaveURL(/\/exams\/registrations/);
    await expect(page.getByRole('heading', { name: /examination registrations/i })).toBeVisible();

    await page.getByRole('link', { name: 'Eligibility & Condonation' }).click();
    await expect(page).toHaveURL(/\/exams\/eligibility/);
    await expect(page.getByRole('heading', { name: /eligibility & condonation/i })).toBeVisible();
    await page.getByRole('button', { name: 'Condonation Requests' }).click();
    await expect(page.getByText(/Factual classroom attendance summaries remain immutable/i)).toBeVisible();

    await page.getByRole('link', { name: 'Exam Fees' }).click();
    await expect(page).toHaveURL(/\/exams\/fees/);
    await expect(page.getByRole('heading', { name: /examination fees/i })).toBeVisible();

    await page.getByRole('link', { name: 'Timetables' }).click();
    await expect(page).toHaveURL(/\/exams\/timetable/);
    await expect(page.getByRole('heading', { name: /examination timetable/i })).toBeVisible();
  });

  test('blocks unauthorized faculty/registrar from Phase 2 exam routes', async ({ page, loginAs }) => {
    await loginAs('registrar');
    await page.goto('/exams/fees');
    await expect(page).toHaveURL(/\/$/);
  });
});
