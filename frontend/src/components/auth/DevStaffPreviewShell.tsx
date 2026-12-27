import { useLayoutEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { DashboardLayout } from '../layout/DashboardLayout';
import { setDevStaffPreviewActive } from '../../services/apiClient';
import type { PortalId } from '../../types/grievance';

interface DevStaffPreviewShellProps {
  portal: Exclude<PortalId, 'citizen'>;
}

/**
 * Local development-only wrapper for visually inspecting existing staff
 * dashboards without staff credentials. Stripped out in production builds.
 */
export function DevStaffPreviewShell({ portal }: DevStaffPreviewShellProps) {
  const isDevOnly = import.meta.env.DEV && !import.meta.env.PROD;

  if (isDevOnly) {
    setDevStaffPreviewActive(true);
  }

  useLayoutEffect(() => {
    if (!isDevOnly) return;
    setDevStaffPreviewActive(true);
    return () => {
      setDevStaffPreviewActive(false);
    };
  }, [isDevOnly]);

  if (!isDevOnly) {
    return <Navigate to="/" replace />;
  }

  return <DashboardLayout portal={portal} devPreview />;
}
