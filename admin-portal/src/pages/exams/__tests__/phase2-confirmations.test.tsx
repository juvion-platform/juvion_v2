// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExamRegistrationsPage from '../ExamRegistrationsPage';
import ExamEligibilityPage from '../ExamEligibilityPage';
import ExamTimetablePage from '../ExamTimetablePage';

const mocks = vi.hoisted(() => ({ mutate: vi.fn(), confirm: vi.fn() }));
vi.mock('../../../hooks/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../../stores/confirmStore', () => ({ confirmAction: mocks.confirm }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: mocks.mutate, isPending: false }),
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    isLoading: false,
    data: ['exam-registrations', 'exam-timetables'].includes(queryKey[0]!) ? {
      items: [{ _id: 'r1', status: 'registered', eligibilityStatus: 'ineligible',
        studentId: { _id: 's1', rollNumber: 'TEST001' }, courseId: { code: 'CS101' },
        date: '2026-12-10', startTime: '09:00', endTime: '12:00' }], pages: 1,
    } : { items: [], pages: 1 },
  }),
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Phase 2 confirmation decisions', () => {
  const cases = [
    { name: 'reject registration', Page: ExamRegistrationsPage, title: 'Reject' },
    { name: 'cancel registration', Page: ExamRegistrationsPage, title: 'Cancel' },
    { name: 'cancel schedule', Page: ExamTimetablePage, title: 'Cancel' },
    { name: 'grant exception', Page: ExamEligibilityPage, text: 'Grant Exception' },
  ];
  for (const entry of cases) {
    for (const confirmed of [false, true]) {
      it(`${entry.name}: confirmed=${confirmed}`, async () => {
        mocks.confirm.mockResolvedValue({ confirmed });
        render(<entry.Page />);
        const button = entry.title ? screen.getByTitle(entry.title) : screen.getByRole('button', { name: entry.text });
        fireEvent.click(button);
        await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce());
        await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(confirmed ? 1 : 0));
      });
    }
  }
});
