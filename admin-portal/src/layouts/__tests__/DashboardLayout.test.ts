import { describe, it, expect } from 'vitest';
import { NAV_ITEMS, getVisibleNavItems } from '../DashboardLayout';

describe('DashboardLayout navigation visibility', () => {
  it('Dashboard is always visible regardless of permissions', () => {
    const items = getVisibleNavItems(NAV_ITEMS, () => false);
    expect(items.map((i) => i.label)).toEqual(['Dashboard']);
  });

  it('filters navigation items based on module read permission', () => {
    const canRead = (m: string) => ['finance', 'academics'].includes(m);
    const items = getVisibleNavItems(NAV_ITEMS, canRead);
    const labels = items.map((i) => i.label);
    expect(labels).toContain('Dashboard');
    expect(labels).toContain('Finance');
    expect(labels).toContain('Academics');
    expect(labels).toContain('Master Data'); // gated on academics
    expect(labels).not.toContain('HR');
    expect(labels).not.toContain('Welfare');
    expect(labels).not.toContain('Admissions');
  });

  it('restricts sidebar items for specialized staff (Accounts) via accessibleModules', () => {
    // Even if staff role has broad read fallback permissions, accessibleModules restricts to Finance
    const canReadAll = () => true;
    const items = getVisibleNavItems(NAV_ITEMS, canReadAll, ['finance']);
    const labels = items.map((i) => i.label);
    expect(labels).toEqual(['Dashboard', 'Finance', 'Notices']);
  });

  it('restricts sidebar items for Warden via accessibleModules', () => {
    const canReadAll = () => true;
    const items = getVisibleNavItems(NAV_ITEMS, canReadAll, ['welfare', 'campus']);
    const labels = items.map((i) => i.label);
    expect(labels).toEqual(['Dashboard', 'Welfare', 'Campus Ops', 'Notices']);
  });

  it('keeps the cross-cutting Notices item for any persona that may read notices', () => {
    const hodReads = (m: string) => ['academics', 'people', 'notices'].includes(m);
    const labels = getVisibleNavItems(NAV_ITEMS, hodReads, ['academics', 'finance', 'welfare', 'people']).map((i) => i.label);
    expect(labels).toContain('Notices');
    const noNotices = getVisibleNavItems(NAV_ITEMS, (m) => m === 'academics', ['academics']).map((i) => i.label);
    expect(noNotices).not.toContain('Notices');
  });

  it('shows full accessible navigation for Leadership when accessibleModules is not set', () => {
    const canReadAll = () => true;
    const items = getVisibleNavItems(NAV_ITEMS, canReadAll, undefined);
    expect(items.length).toBe(NAV_ITEMS.length);
  });

  describe('Examination Branch sidebar visibility by persona (AC7.1)', () => {
    function checkerFrom(grants: string[]) {
      return (mod: string, action: string, sub?: string): boolean => {
        if (grants.includes('*:*') || grants.includes(`${mod}:*`) || grants.includes(`${mod}:${action}`)) {
          return true;
        }
        if (sub) return grants.includes(`${mod}/${sub}:${action}`);
        return grants.some((g) => g.startsWith(`${mod}/`) && g.endsWith(`:${action}`));
      };
    }

    it.each([
      ['Super Admin', ['*:*'], undefined, true],
      ['Institution Admin', ['*:*'], undefined, true],
      ['Exam Controller (ST-EXAM)', ['academics:read', 'academics/exams:create', 'academics/exams:update', 'academics/exams:delete', 'academics/evaluation:create', 'academics/results:create'], ['academics'], true],
      ['Principal (L-PRIN)', ['academics:read', 'academics/results:approve'], undefined, true],
      ['HOD (F-HOD)', ['academics:read', 'academics:create', 'academics:update', 'academics:delete'], undefined, true],
      ['Faculty (F-FAC)', ['academics:read', 'academics/attendance:create', 'academics/marks:create', 'academics/coursework:create'], undefined, false],
      ['Student (L-STU)', ['academics:read'], undefined, false],
      ['Parent (L-PAR)', ['academics:read'], ['academics', 'finance', 'welfare', 'people'], false],
      ['Registrar (ST-REG)', ['academics:read', 'people:read'], ['people', 'academics'], false],
      ['TPO (ST-TPO)', ['academics:read', 'placement:read'], ['placement', 'student-dev'], false],
      ['IQAC (ST-IQAC)', ['academics:read', 'compliance:read'], ['compliance', 'academics'], false],
      ['Classroom Coord (ST-ACOPS-CR)', ['academics:read'], ['academics', 'student-dev', 'people'], false],
      ['Course Coord (ST-ACOPS-CC)', ['academics:read', 'academics/course-offerings:create', 'academics/lesson-plans:update', 'academics/internal-assessments:create'], ['academics'], false],
    ])('%s → Examination Branch visible: %s', (_persona, grants, accessibleModules, expected) => {
      const hasPermission = checkerFrom(grants);
      const visible = getVisibleNavItems(
        NAV_ITEMS,
        (m) => hasPermission(m, 'read'),
        accessibleModules,
        hasPermission,
      );
      expect(visible.some((i) => i.label === 'Examination Branch')).toBe(expected);
    });

    it('exposes Phase 1, Phase 2, Phase 3, Phase 4 and Phase 5 grouped children under Examination Branch', () => {
      const examNav = NAV_ITEMS.find((i) => i.label === 'Examination Branch');
      expect(examNav?.to).toBe('/exams');
      expect(examNav?.children).toEqual([
        { to: '/exams/overview', label: 'Overview' },
        { label: 'Planning', section: true },
        { to: '/exams/sessions', label: 'Examination Sessions' },
        { to: '/exams/policies', label: 'Examination Policies' },
        { to: '/exams/notifications', label: 'Notifications' },
        { to: '/exams/timetable', label: 'Timetables' },
        { label: 'Candidates & Fees', section: true },
        { to: '/exams/registrations', label: 'Registrations' },
        { to: '/exams/eligibility', label: 'Eligibility & Condonation' },
        { to: '/exams/fees', label: 'Exam Fees' },
        { to: '/exams/hall-tickets', label: 'Hall Tickets' },
        { label: 'Operations', section: true },
        { to: '/exams/seating', label: 'Centres & Seating' },
        { to: '/exams/invigilation', label: 'Invigilation' },
        { to: '/exams/operations', label: 'Exam-Day Operations' },
        { label: 'Evaluation', section: true },
        { to: '/exams/question-papers', label: 'Question Papers' },
        { to: '/exams/evaluation', label: 'Evaluation & Marks' },
        { to: '/exams/results', label: 'Results Management' },
        { label: 'Setup', section: true },
        { to: '/exams/configuration', label: 'Configuration' },
      ]);
    });
  });
});
