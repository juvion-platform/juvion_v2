import { Routes, Route, Navigate } from 'react-router-dom';
import Breadcrumbs from '../components/ui/Breadcrumbs';
import RequireExamBranchAccess from '../components/RequireExamBranchAccess';
import ExamOverviewPage from './exams/ExamOverviewPage';
import ExamSessionsPage from './exams/ExamSessionsPage';
import ExamPoliciesPage from './exams/ExamPoliciesPage';
import ExamConfigurationPage from './exams/ExamConfigurationPage';
import ExamNotificationsPage from './exams/ExamNotificationsPage';
import ExamRegistrationsPage from './exams/ExamRegistrationsPage';
import ExamEligibilityPage from './exams/ExamEligibilityPage';
import ExamFeesPage from './exams/ExamFeesPage';
import ExamTimetablePage from './exams/ExamTimetablePage';
import ExamCentresSeatingPage from './exams/ExamCentresSeatingPage';
import ExamInvigilationPage from './exams/ExamInvigilationPage';
import ExamHallTicketsPage from './exams/ExamHallTicketsPage';
import ExamDayOpsPage from './exams/ExamDayOpsPage';
import ExamQuestionPapersPage from './exams/ExamQuestionPapersPage';
import ExamEvaluationPage from './exams/ExamEvaluationPage';
import ExamResultsPage from './exams/ExamResultsPage';

function ExamsShell({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <Breadcrumbs className="mb-4" />
      {children}
    </div>
  );
}

export default function Exams() {
  return (
    <ExamsShell>
      <Routes>
        <Route index element={<Navigate to="overview" replace />} />
        <Route
          path="overview"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamOverviewPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="sessions"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamSessionsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="policies"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamPoliciesPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="notifications"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamNotificationsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="registrations"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamRegistrationsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="eligibility"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamEligibilityPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="fees"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamFeesPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="timetable"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamTimetablePage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="seating"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamCentresSeatingPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="invigilation"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamInvigilationPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="hall-tickets"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamHallTicketsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="operations"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamDayOpsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="question-papers"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamQuestionPapersPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="evaluation"
          element={
            <RequireExamBranchAccess subDomain="evaluation">
              <ExamEvaluationPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="results"
          element={
            <RequireExamBranchAccess subDomain="results">
              <ExamResultsPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="configuration"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamConfigurationPage />
            </RequireExamBranchAccess>
          }
        />
        <Route
          path="configuration/:entity"
          element={
            <RequireExamBranchAccess subDomain="exams">
              <ExamConfigurationPage />
            </RequireExamBranchAccess>
          }
        />
        <Route path="*" element={<Navigate to="overview" replace />} />
      </Routes>
    </ExamsShell>
  );
}
