import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithProviders } from '../../../__tests__/test-utils';
import { GradeTemplateForm, CentreTemplateForm, QuestionPaperSchemaForm } from '../ExamConfigForms';

vi.mock('../../../services/academics', () => ({
  listCourses: vi.fn().mockResolvedValue({ items: [] }),
  listProgrammes: vi.fn().mockResolvedValue({ items: [] }),
  listRegulations: vi.fn().mockResolvedValue({ items: [] }),
}));
vi.mock('../../../services/people', () => ({
  listFaculty: vi.fn().mockResolvedValue({ items: [] }),
}));
vi.mock('../../../services/exam-config', () => ({
  listExamRooms: vi.fn().mockResolvedValue({
    items: [{ _id: 'r1', code: 'EX-LAB01', name: 'Computing Lab', capacity: 30 }],
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Examination Branch UI defect regressions (UI-003, UI-004, UI-005, UI-006)', () => {
  it('UI-003: initializes GradeTemplateForm grade bands sorted in descending order of minimum marks', async () => {
    renderWithProviders(
      <GradeTemplateForm
        initial={{
          name: 'Unsorted Source',
          scheme: 'absolute',
          basis: 'percentage',
          maxMarks: 100,
          status: 'active',
          bands: [
            { letter: 'F', minValue: 0, gradePoint: 0 },
            { letter: 'A', minValue: 70, gradePoint: 8 },
            { letter: 'O', minValue: 90, gradePoint: 10 },
            { letter: 'B+', minValue: 60, gradePoint: 7 },
            { letter: 'A+', minValue: 80, gradePoint: 9 },
            { letter: 'C', minValue: 40, gradePoint: 5 },
            { letter: 'B', minValue: 50, gradePoint: 6 },
          ],
        }}
        saving={false}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );

    const inputs = (await screen.findAllByLabelText(/^Grade letter row/)) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(['O', 'A+', 'A', 'B+', 'B', 'C', 'F']);
    expect(screen.getByRole('button', { name: /Sort Descending/i })).toBeInTheDocument();
  });

  it('UI-004: renders visible labels for Examination Room, Invigilator Count, Capacity Override, and Actions', async () => {
    renderWithProviders(
      <CentreTemplateForm
        initial={{
          code: 'CTR-1',
          name: 'Main Block',
          rooms: [{ examRoomId: 'r1', invigilatorCount: 2, capacityOverride: 30 }],
        }}
        saving={false}
        onCancel={() => {}}
        onSubmit={() => {}}
      />,
    );

    expect(screen.getAllByText('Examination Room').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Invigilator Count').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Capacity Override').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Actions').length).toBeGreaterThan(0);
  });

  it('UI-005 & UI-006: renders section column labels and updated Question Papers banner with link', async () => {
    renderWithProviders(
      <QuestionPaperSchemaForm initial={null} saving={false} onCancel={() => {}} onSubmit={() => {}} />,
    );

    expect(screen.queryByText(/arrive in Phase 4/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Question Papers/i })).toHaveAttribute('href', '/exams/question-papers');
    expect(screen.getAllByText('Section Name').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Number of Questions').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Marks per Question').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Rubric / Cognitive Level').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Internal Choice').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Actions').length).toBeGreaterThan(0);

    // Check section mismatch validation remains intact
    const qInput = screen.getByLabelText('Number of Questions row 1');
    fireEvent.change(qInput, { target: { value: '1' } });
    expect(await screen.findByText(/must equal Total Marks/i)).toBeInTheDocument();
  });
});
