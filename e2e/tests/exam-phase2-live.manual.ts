import { test, expect } from './fixtures/auth-fixture';

test('live Phase 2 demo data, previews, exports and page screenshots', async ({ page, loginAs }, testInfo) => {
  await loginAs('principal');
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const screenshot = async (name: string) => {
    await expect(page.getByText('Loading data…', { exact: true })).toHaveCount(0);
    const path = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  };
  const screens = [
    ['notifications', 'examination notifications', '/exams/notifications'],
    ['registrations', 'examination registrations', '/exams/registrations'],
    ['eligibility', 'eligibility & condonation', '/exams/registrations'],
    ['fees', 'examination fees', '/exams/fees/outstanding'],
    ['timetable', 'examination timetable', '/exams/timetables'],
  ];
  for (const [path, heading, apiPath] of screens) {
    const loaded = page.waitForResponse(r => r.url().includes(`/api/academics${apiPath}`) && r.request().method() === 'GET');
    await page.goto(`/exams/${path}`);
    await expect(page.getByRole('heading', { name: new RegExp(heading!, 'i') })).toBeVisible();
    const response = await loaded;
    expect(response.status(), `${path} data API`).toBe(200);
    await screenshot(path!);
    if (path === 'registrations') {
      await page.getByRole('button', { name: 'Preview & Commit Registrations' }).click();
      const preview = page.waitForResponse(r => r.url().includes('/registrations/preview'));
      await page.getByRole('button', { name: 'Preview Candidates', exact: true }).click();
      const result = await preview;
      expect(result.status()).toBe(200);
      const body = await result.json();
      expect(body.summary.total).toBeGreaterThan(0);
      await screenshot('registration-preview');
    }
    if (path === 'eligibility') {
      const condonations = page.waitForResponse(r => r.url().includes('/condonation-requests') && r.request().method() === 'GET');
      await page.getByRole('button', { name: 'Condonation Requests' }).click();
      expect((await condonations).status()).toBe(200);
      await screenshot('condonation');
    }
    if (path === 'fees') {
      const report = await response.json();
      expect(report.rows.length).toBeGreaterThan(0);
      expect(report.totals.billed).toBeGreaterThan(0);
      const billed = report.rows.find((row: any) => row.invoice?.invoiceNumber);
      expect(billed).toBeTruthy();
      await expect(page.getByText(billed.invoice.invoiceNumber, { exact: true })).toBeVisible();
      const preview = page.waitForResponse(r => r.url().includes('/fees/preview'));
      await page.getByRole('button', { name: 'Preview Server Fees' }).click();
      const previewResponse = await preview;
      expect(previewResponse.status()).toBe(200);
      const previewBody = await previewResponse.json();
      expect(previewBody.items.some((row: any) => Number(row.netPayable) > 0)).toBe(true);
      await expect(page.getByRole('heading', { name: 'Server-Calculated Exam Fee Breakdown' })).toBeVisible();
      await screenshot('fee-preview');
    }
    if (path === 'timetable') {
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: /pdf/i }).click();
      const file = await download;
      expect(await file.failure()).toBeNull();
      await file.saveAs(testInfo.outputPath('timetable.pdf'));
      await page.getByRole('button', { name: 'Calendar Grid' }).click();
      await screenshot('timetable-calendar');
    }
  }
  expect(errors).toEqual([]);
});
