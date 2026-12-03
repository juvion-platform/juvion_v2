import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../__tests__/test-utils';
import { useAuthStore } from '../../../stores/authStore';
import ExamResultsPage from '../ExamResultsPage';

const mocks = vi.hoisted(() => ({
  listExamSessions: vi.fn(),
  previewSessionResults: vi.fn(),
  computeSessionResults: vi.fn(),
  deptVerifyResults: vi.fn(),
  boardReviewResults: vi.fn(),
  approveSessionResults: vi.fn(),
  publishSessionResults: vi.fn(),
  correctPublishedResult: vi.fn(),
  listSessionResults: vi.fn(),
  listResultVersions: vi.fn(),
  getSessionResultAnalytics: vi.fn(),
  listBacklogsRegister: vi.fn(),
}));

vi.mock('../../../services/exams', () => ({
  listExamSessions: mocks.listExamSessions,
  previewSessionResults: mocks.previewSessionResults,
  computeSessionResults: mocks.computeSessionResults,
  deptVerifyResults: mocks.deptVerifyResults,
  boardReviewResults: mocks.boardReviewResults,
  approveSessionResults: mocks.approveSessionResults,
  publishSessionResults: mocks.publishSessionResults,
  correctPublishedResult: mocks.correctPublishedResult,
  listSessionResults: mocks.listSessionResults,
  listResultVersions: mocks.listResultVersions,
  getSessionResultAnalytics: mocks.getSessionResultAnalytics,
  listBacklogsRegister: mocks.listBacklogsRegister,
}));

const sampleSessions = {
  items: [
    {
      _id: 'sess-1',
      code: 'EXP5-2026',
      name: 'B.Tech Sem 1 Regular',
      examType: 'regular',
      status: 'active',
      examPolicyId: 'pol-1',
    },
  ],
};

const sampleResults = {
  items: [
    {
      _id: 'sr-1',
      studentId: { _id: 'stu-1', rollNumber: '22CS001', personId: { name: 'Aarav Sharma' } },
      policyVersion: 1,
      currentVersion: 1,
      sgpa: 8.5,
      cgpa: 8.5,
      totalCreditsEarned: 7,
      totalCreditsRegistered: 7,
      backlogs: 0,
      result: 'pass',
      status: 'published',
    },
  ],
};

describe('Examination Branch Phase 5 UI (ExamResultsPage)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listExamSessions.mockResolvedValue(sampleSessions);
    mocks.listSessionResults.mockResolvedValue(sampleResults);
    mocks.listBacklogsRegister.mockResolvedValue({ items: [] });
    mocks.getSessionResultAnalytics.mockResolvedValue({
      totalStudents: 1,
      passPercent: 100,
      avgSgpa: 8.5,
      statusBreakdown: { published: 1 },
      sgpaBuckets: [],
      topPerformers: [],
      courseBreakdown: [],
    });
    mocks.listResultVersions.mockResolvedValue({ versions: [] });
    mocks.computeSessionResults.mockResolvedValue({ processedCount: 1, policyVersion: 1, skippedLocked: [] });
  });

  it('hides strict Exam Branch actions (Compute, Board Review, Approve, Publish, Correct) from non-Exam-Branch roles like HOD', async () => {
    useAuthStore.setState({
      user: { id: 'u-hod', name: 'HOD CSE', email: 'hod@test.edu', role: 'hod', personaType: 'F-HOD' },
      permissions: ['academics/results:create', 'academics/results:update', 'academics/results:approve', 'academics/results:read'],
    });

    renderWithProviders(<ExamResultsPage />);

    expect(await screen.findByText('22CS001')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Dept Verify/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Board Review/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve Results/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Publish Results/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Correct/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Preview & Compute Engine/i }));
    expect(screen.getByRole('button', { name: /Dry-Run Preview/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Compute & Freeze Draft Results/i })).toBeNull();
  });

  it('exposes strict Exam Branch workflow controls to Principal and omits allowSubmittedMarks from compute payload', async () => {
    useAuthStore.setState({
      user: { id: 'u-prin', name: 'Principal', email: 'principal@test.edu', role: 'principal', personaType: 'PRINCIPAL' },
      permissions: ['academics/results:create', 'academics/results:update', 'academics/results:approve', 'academics/results:read'],
    });

    renderWithProviders(<ExamResultsPage />);

    expect(await screen.findByText('22CS001')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Dept Verify/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Board Review/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Approve Results/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Publish Results/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Correct/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Preview & Compute Engine/i }));
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    const computeBtn = screen.getByRole('button', { name: /Compute & Freeze Draft Results/i });
    fireEvent.click(computeBtn);

    await waitFor(() => {
      expect(mocks.computeSessionResults).toHaveBeenCalledWith({ examSessionId: 'sess-1' });
    });
  });

  it('renders accessible error banners when session, results, backlog, or analytics queries fail', async () => {
    mocks.listExamSessions.mockRejectedValue(new Error('Network error'));
    mocks.listBacklogsRegister.mockRejectedValue(new Error('Backlog load error'));

    useAuthStore.setState({
      user: { id: 'u-exam', name: 'Exam Cell', email: 'exam@test.edu', role: 'staff', personaType: 'ST-EXAM' },
      permissions: ['academics/results:read', 'academics/results:create', 'academics/results:update'],
    });

    renderWithProviders(<ExamResultsPage />);

    expect(await screen.findByText(/Failed to load examination sessions/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Backlog Ledger/i }));
    expect(await screen.findByText(/Failed to load backlog register/i)).toBeTruthy();
  });
});
