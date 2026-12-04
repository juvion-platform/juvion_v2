import { test, expect } from './fixtures/auth-fixture';
import {
  createSyntheticExamBase,
  getJson,
  loginWithCredentials,
  postJson,
  selectOptionByValueOrText,
} from './utils/exam-test-factory';

async function setupPhase3Scenario() {
  const ctx = await createSyntheticExamBase('P3');
  const { principalApi, fixture } = ctx;

  // 1. Allocate exam room to session
  await postJson(principalApi, '/api/academics/exams/centres/allocate', {
    examSessionId: fixture.session._id,
    allocations: [
      {
        examRoomId: fixture.rooms[0]!._id,
        allocatedCapacity: 30,
        invigilatorsRequired: 1,
      },
    ],
  });

  // 2. Create, approve & publish timetable schedule within session dates
  const draft = await postJson(principalApi, '/api/academics/exams/timetables/draft', {
    examSessionId: fixture.session._id,
    semesterId: fixture.semesterId,
    courseId: fixture.courseId,
    date: fixture.session.examStartDate,
    startTime: '09:30',
    endTime: '12:30',
    roomId: fixture.rooms[0]!._id,
  });
  const schedId = String(draft._id ?? draft.schedule?._id);
  await postJson(principalApi, `/api/academics/exams/timetables/${schedId}/approve`);
  await postJson(principalApi, `/api/academics/exams/timetables/${schedId}/publish`);

  // 3. Generate seating plan
  await postJson(principalApi, '/api/academics/exams/seating/generate', {
    examSessionId: fixture.session._id,
    examScheduleId: schedId,
    roomIds: [fixture.rooms[0]!._id],
    respectAccommodations: true,
  });

  // 4. Generate invigilation roster, assign synthetic faculty cleanly, and publish
  await postJson(principalApi, '/api/academics/exams/invigilation/generate', {
    examSessionId: fixture.session._id,
    examScheduleId: schedId,
    maxDutiesPerFaculty: 4,
  });
  await postJson(principalApi, '/api/academics/exams/invigilation/assign', {
    examScheduleId: schedId,
    roomName: fixture.rooms[0]!.name,
    newFacultyId: fixture.faculty.facultyId,
    role: 'chief',
    reason: 'Assign synthetic faculty for E2E duty visibility',
  });
  const rosters = await getJson<{ items?: any[] }>(principalApi, '/api/academics/exams/invigilation', {
    examSessionId: fixture.session._id,
    examScheduleId: schedId,
  });
  const rosterId = String(rosters.items?.[0]?._id);
  await postJson(principalApi, `/api/academics/exams/invigilation/${rosterId}/publish`, {
    notifyFaculty: false,
    reason: 'Publish synthetic invigilation roster',
  });

  // 5. Generate and immediately issue Hall Tickets
  await postJson(principalApi, '/api/academics/exams/hall-tickets/generate', {
    examSessionId: fixture.session._id,
    issueImmediately: true,
  });
  const tickets = await getJson<{ items?: any[] }>(principalApi, '/api/academics/exams/hall-tickets', {
    examSessionId: fixture.session._id,
    limit: 50,
  });

  return {
    fixture,
    schedId,
    sampleTicket: tickets.items?.[0],
  };
}

test.describe('Examination Branch — Phase 3 Operations & Scoped Faculty UI', () => {
  test('principal can operate Centres & Seating, Invigilation, Hall Tickets, and Exam-Day Operations with live synthetic data', async ({
    page,
    loginAs,
  }) => {
    const { fixture, sampleTicket } = await setupPhase3Scenario();
    try {
      await loginAs('principal');

      for (const [path, heading] of [
        ['/exams/seating', /Centres & Seating Plans/i],
        ['/exams/invigilation', /Invigilation & Faculty Duties/i],
        ['/exams/hall-tickets', /Hall Tickets/i],
        ['/exams/operations', /Exam-Day Operations/i],
      ] as const) {
        await page.goto(path);
        await expect(page.getByRole('heading', { name: heading })).toBeVisible({ timeout: 10_000 });
      }

      // Select synthetic session on Hall Tickets page and verify issued HT + QR verifier workflow
      await page.goto('/exams/hall-tickets');
      await selectOptionByValueOrText(page, 0, fixture.session._id);
      await expect(page.getByText(/HT-/).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(fixture.students[0]!.rollNumber).first()).toBeVisible();

      await page.getByRole('button', { name: /Verify QR Token/i }).click();
      await expect(page.getByText(/Public QR Token Verifier/i)).toBeVisible();
      if (sampleTicket?.qrToken) {
        await page.getByPlaceholder(/Paste QR token string/i).fill(String(sampleTicket.qrToken));
        await page.getByRole('button', { name: /^Verify Token$/i }).click();
        await expect(page.getByText(/VALID|verified/i).first()).toBeVisible({ timeout: 10_000 });
      }
    } finally {
      await fixture.dispose();
    }
  });

  test('faculty sees narrow /academics/exam-duties outside exam branch and is blocked from /exams/* admin pages', async ({
    page,
  }) => {
    const { fixture } = await setupPhase3Scenario();
    try {
      await loginWithCredentials(page, fixture.faculty.email, fixture.faculty.password);

      // Exam Branch admin routes must redirect away
      await page.goto('/exams/hall-tickets');
      await expect(page).not.toHaveURL(/\/exams\/hall-tickets/);

      // Scoped faculty duties entry displays assigned schedule & room
      await page.goto('/academics/exam-duties');
      await expect(page.getByRole('heading', { name: /My Examination Duties/i })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(fixture.courseCode).first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByText(fixture.rooms[0]!.name).first()).toBeVisible();
    } finally {
      await fixture.dispose();
    }
  });
});
