import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from './context/LanguageContext';
import { ThemeProvider } from './context/ThemeContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { DevStaffPreviewShell } from './components/auth/DevStaffPreviewShell';
import { DashboardLayout } from './components/layout/DashboardLayout';
import { NandedLandingPage } from './pages/public/NandedLandingPage';
import { RegisterPage } from './pages/public/RegisterPage';
import { LoginPage } from './pages/public/LoginPage';
import { ForgotPasswordPage } from './pages/public/ForgotPasswordPage';
import { CitizenHelpPage } from './pages/public/CitizenHelpPage';
import { GrievanceHelpPage } from './pages/public/GrievanceHelpPage';
import { PrivacyPolicyPage } from './pages/public/PrivacyPolicyPage';
import { TermsOfUsePage } from './pages/public/TermsOfUsePage';
import { AccessibilityPage } from './pages/public/AccessibilityPage';
import { PortalOverviewPage } from './pages/public/PortalOverviewPage';
import { CitizenIntakePage } from './pages/CitizenIntakePage';
import { CitizenTrackingPage } from './pages/CitizenTrackingPage';
import { CitizenDashboardPage } from './pages/citizen/CitizenDashboardPage';
import { CitizenHistoryPage } from './pages/citizen/CitizenHistoryPage';
import { CivicAlertsDevPreviewPage } from './pages/citizen/CivicAlertsDevPreviewPage';
import { OfficerOverviewPage } from './pages/officer/OfficerOverviewPage';
import { OfficerAssignedPage } from './pages/officer/OfficerAssignedPage';
import { OfficerGrievanceDetailPage } from './pages/officer/OfficerGrievanceDetailPage';
import { DepartmentDashboardPage } from './pages/department/DepartmentDashboardPage';
import { DepartmentAnalyticsPage } from './pages/department/DepartmentAnalyticsPage';
import { DepartmentOfficerPerformancePage } from './pages/department/DepartmentOfficerPerformancePage';
import { HumanReviewDashboardPage } from './pages/human-review/HumanReviewDashboardPage';
import { SensitiveCasesPage } from './pages/human-review/SensitiveCasesPage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminDepartmentsPage } from './pages/admin/AdminDepartmentsPage';
import { AdminAnalyticsPage } from './pages/admin/AdminAnalyticsPage';
import { AdminEscalationsPage } from './pages/admin/AdminEscalationsPage';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { AdminStaffPage } from './pages/admin/AdminStaffPage';
import { AdminPolicyManagementPage } from './pages/admin/AdminPolicyManagementPage';
import { RecurringHotspotsPage } from './pages/shared/RecurringHotspotsPage';
import { CivicAlertsManagementPage } from './pages/shared/CivicAlertsManagementPage';
import { UnauthorizedPage } from './pages/UnauthorizedPage';
import { NotFoundPage } from './pages/NotFoundPage';

export function AppRoutes() {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <Routes>
          {/* Public Nanded District Landing & Account Pages */}
          <Route path="/" element={<NandedLandingPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/help" element={<CitizenHelpPage />} />
          <Route path="/faq" element={<CitizenHelpPage />} />
          <Route path="/citizen-assistance" element={<CitizenHelpPage />} />
          <Route path="/grievance-help" element={<GrievanceHelpPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/terms-of-use" element={<TermsOfUsePage />} />
          <Route path="/accessibility" element={<AccessibilityPage />} />
          <Route path="/portal-overview" element={<PortalOverviewPage />} />

          {/* Portal 1: Citizen Portal */}
          <Route
            path="/citizen"
            element={
              <ProtectedRoute portal="citizen">
                <DashboardLayout portal="citizen" />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<CitizenDashboardPage />} />
            <Route path="register-grievance" element={<CitizenIntakePage />} />
            <Route path="track-grievance" element={<CitizenTrackingPage />} />
            <Route path="track-grievance/:referenceId" element={<CitizenTrackingPage />} />
            <Route path="grievance-history" element={<CitizenHistoryPage />} />
          </Route>

          {/* Preserved tracking aliases (authenticated) */}
          <Route
            path="/track"
            element={
              <ProtectedRoute portal="citizen">
                <DashboardLayout portal="citizen">
                  <CitizenTrackingPage />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/track/:referenceId"
            element={
              <ProtectedRoute portal="citizen">
                <DashboardLayout portal="citizen">
                  <CitizenTrackingPage />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Portal 2: Officer Portal */}
          <Route
            path="/officer"
            element={
              <ProtectedRoute portal="officer">
                <DashboardLayout portal="officer" />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<OfficerOverviewPage />} />
            <Route path="assigned-grievances" element={<OfficerAssignedPage />} />
            <Route path="grievance-details/:id" element={<OfficerGrievanceDetailPage />} />
            <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="officer" />} />
          </Route>

          {/* Portal 3: Department Portal */}
          <Route
            path="/department"
            element={
              <ProtectedRoute portal="department">
                <DashboardLayout portal="department" />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<DepartmentDashboardPage />} />
            <Route path="department-analytics" element={<DepartmentAnalyticsPage />} />
            <Route path="officer-performance" element={<DepartmentOfficerPerformancePage />} />
            <Route path="recurring-hotspots" element={<RecurringHotspotsPage portal="department" />} />
            <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="department" />} />
          </Route>

          {/* Portal 4: Human Review Portal */}
          <Route
            path="/human-review"
            element={
              <ProtectedRoute portal="human-review">
                <DashboardLayout portal="human-review" />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<HumanReviewDashboardPage />} />
            <Route path="sensitive-cases" element={<SensitiveCasesPage />} />
          </Route>
          <Route
            path="/reviewer"
            element={
              <ProtectedRoute portal="human-review">
                <DashboardLayout portal="human-review">
                  <HumanReviewDashboardPage />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Portal 5: Administrator / Collector Portal */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute portal="admin">
                <DashboardLayout portal="admin" />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<AdminDashboardPage />} />
            <Route path="departments" element={<AdminDepartmentsPage />} />
            <Route path="analytics" element={<AdminAnalyticsPage />} />
            <Route path="escalations" element={<AdminEscalationsPage />} />
            <Route path="audit-logs" element={<AdminAuditLogsPage />} />
            <Route path="staff" element={<AdminStaffPage />} />
            <Route path="policies" element={<AdminPolicyManagementPage />} />
            <Route path="recurring-hotspots" element={<RecurringHotspotsPage portal="admin" />} />
            <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="admin" />} />
          </Route>
          <Route
            path="/supervisor"
            element={
              <ProtectedRoute portal="admin">
                <DashboardLayout portal="admin">
                  <AdminDashboardPage />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Local Development-Only Staff Visual Preview Routes (disabled in production) */}
          {import.meta.env.DEV && !import.meta.env.PROD && (
            <>
              <Route path="/dev-preview/citizen/civic-alerts" element={<CivicAlertsDevPreviewPage />} />
              <Route path="/dev-preview/officer" element={<DevStaffPreviewShell portal="officer" />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={<OfficerOverviewPage />} />
                <Route path="assigned-grievances" element={<OfficerAssignedPage />} />
                <Route path="grievance-details/:id" element={<OfficerGrievanceDetailPage />} />
                <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="officer" />} />
              </Route>
              <Route path="/dev-preview/department" element={<DevStaffPreviewShell portal="department" />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={<DepartmentDashboardPage />} />
                <Route path="department-analytics" element={<DepartmentAnalyticsPage />} />
                <Route path="officer-performance" element={<DepartmentOfficerPerformancePage />} />
                <Route path="recurring-hotspots" element={<RecurringHotspotsPage portal="department" devPreview />} />
                <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="department" />} />
              </Route>
              <Route path="/dev-preview/human-review" element={<DevStaffPreviewShell portal="human-review" />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={<HumanReviewDashboardPage />} />
                <Route path="sensitive-cases" element={<SensitiveCasesPage />} />
              </Route>
              <Route path="/dev-preview/admin" element={<DevStaffPreviewShell portal="admin" />}>
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route path="dashboard" element={<AdminDashboardPage />} />
                <Route path="departments" element={<AdminDepartmentsPage />} />
                <Route path="analytics" element={<AdminAnalyticsPage />} />
                <Route path="escalations" element={<AdminEscalationsPage />} />
                <Route path="audit-logs" element={<AdminAuditLogsPage />} />
                <Route path="staff" element={<AdminStaffPage />} />
                <Route path="policies" element={<AdminPolicyManagementPage />} />
                <Route path="recurring-hotspots" element={<RecurringHotspotsPage portal="admin" devPreview />} />
                <Route path="civic-alerts" element={<CivicAlertsManagementPage portal="admin" />} />
              </Route>
            </>
          )}

          <Route path="/unauthorized" element={<UnauthorizedPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </LanguageProvider>
    </ThemeProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
