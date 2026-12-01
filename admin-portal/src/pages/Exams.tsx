import { Routes, Route, Navigate } from 'react-router-dom';
import Breadcrumbs from '../components/ui/Breadcrumbs';
import RequireExamBranchAccess from '../components/RequireExamBranchAccess';
import ExamOverviewPage from './exams/ExamOverviewPage';
import ExamSessionsPage from './exams/ExamSessionsPage';
import ExamPoliciesPage from './exams/ExamPoliciesPage';
import ExamConfigurationPage from './exams/ExamConfigurationPage';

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
