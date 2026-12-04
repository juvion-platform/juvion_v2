import { Navigate } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import { hasExamBranchAccess } from '../lib/examPermissions';

/**
 * Direct-URL guard for `/exams/*`.
 * Enforces Examination Branch visibility rules (AC7.1) plus optional sub-domain
 * permission mirroring backend `authorize('academics', action, { subDomain })`.
 */
export default function RequireExamBranchAccess({
  subDomain,
  action = 'read',
  children,
}: {
  subDomain?: string;
  action?: string;
  children: React.ReactNode;
}) {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const allowed =
    hasExamBranchAccess(hasPermission) &&
    (!subDomain || hasPermission('academics', action, subDomain));
  if (!allowed) return <Navigate to="/" replace />;
  return <>{children}</>;
}
