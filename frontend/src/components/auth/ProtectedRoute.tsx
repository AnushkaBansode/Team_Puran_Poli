import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  canRoleAccessPortal,
  getDefaultDashboardRoute,
  getExplicitStaffSession,
  hasActiveCitizenSession,
  STAFF_AUTH_CHANGED_EVENT,
} from '../../services/apiClient';
import type { PortalId } from '../../types/grievance';

export function ProtectedRoute({
  portal,
  children,
}: {
  portal: PortalId;
  children: ReactNode;
}) {
  const location = useLocation();
  const [sessionTick, setSessionTick] = useState(0);

  useEffect(() => {
    const onAuthChanged = () => setSessionTick((n) => n + 1);
    window.addEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    return () => {
      window.removeEventListener(STAFF_AUTH_CHANGED_EVENT, onAuthChanged);
    };
  }, []);

  const staffSession = sessionTick >= 0 ? getExplicitStaffSession() : null;
  const citizenAuthed = sessionTick >= 0 ? hasActiveCitizenSession() : false;

  // Scenario 2: Unauthenticated visitors cannot enter protected portals; redirect cleanly to login landing page
  if (!staffSession && !citizenAuthed) {
    return (
      <Navigate
        to="/"
        replace
        state={{
          from: location.pathname,
          portal,
        }}
      />
    );
  }

  // Role RBAC: Authenticated actors attempting an unauthorized portal redirect to their own default dashboard
  const allowed = canRoleAccessPortal(staffSession, portal, citizenAuthed);
  if (!allowed) {
    return <Navigate to={getDefaultDashboardRoute(staffSession, citizenAuthed)} replace />;
  }

  return <>{children}</>;
}
