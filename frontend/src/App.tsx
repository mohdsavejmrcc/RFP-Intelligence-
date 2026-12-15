import { lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { AuthCallback } from 'tenneo-auth-plugin';
import { AppAuthRoot } from './auth/AppAuthRoot';
import { useAuth } from './contexts/AuthContext';
import { tenneoEnabled } from './config/tenneo';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AdminRoute } from './components/AdminRoute';
import { AppLayout } from './layouts/AppLayout';
import { UserWorkspaceLayout } from './layouts/UserWorkspaceLayout';
import { LoginPage } from './pages/auth/LoginPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { SsoCompletePage } from './pages/auth/SsoCompletePage';
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const RfpsPage = lazy(() => import('./pages/RfpsPage').then((m) => ({ default: m.RfpsPage })));
const CompliancePage = lazy(() => import('./pages/CompliancePage').then((m) => ({ default: m.CompliancePage })));
const GapAnalysisPage = lazy(() => import('./pages/GapAnalysisPage').then((m) => ({ default: m.GapAnalysisPage })));
const ProductContextPage = lazy(() =>
  import('./pages/admin/ProductContextPage').then((m) => ({ default: m.ProductContextPage }))
);
const ProfilePage = lazy(() => import('./pages/workspace/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const WorkspaceSettingsPage = lazy(() =>
  import('./pages/workspace/WorkspaceSettingsPage').then((m) => ({ default: m.WorkspaceSettingsPage }))
);
const UserDashboardPage = lazy(() =>
  import('./pages/workspace/UserDashboardPage').then((m) => ({ default: m.UserDashboardPage }))
);
const UploadRfpPage = lazy(() => import('./pages/workspace/UploadRfpPage').then((m) => ({ default: m.UploadRfpPage })));
const AssessmentsPage = lazy(() =>
  import('./pages/workspace/AssessmentsPage').then((m) => ({ default: m.AssessmentsPage }))
);
const IntelligenceReportPage = lazy(() =>
  import('./pages/workspace/IntelligenceReportPage').then((m) => ({ default: m.IntelligenceReportPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const LEGACY_ADMIN_PATHS = [
  'rfps',
  'compliance',
  'gap-analysis',
  'users',
  'settings',
];

function LegacyComplianceRedirect() {
  const { rfpId } = useParams();
  return <Navigate to={`/admin/compliance/${rfpId}`} replace />;
}

function HomeRedirect() {
  const { user, hasRole } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (hasRole('admin', 'super_admin')) return <Navigate to="/admin" replace />;
  return <Navigate to="/app" replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppAuthRoot>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            {tenneoEnabled ? (
              <>
                <Route
                  path="/callback"
                  element={
                    <AuthCallback loginPath="/login" successPath="/auth/sso-complete" homePath="/" />
                  }
                />
                <Route path="/auth/sso-complete" element={<SsoCompletePage />} />
              </>
            ) : null}

            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<HomeRedirect />} />

              <Route element={<AdminRoute />}>
                <Route path="/admin" element={<AppLayout />}>
                  <Route index element={<DashboardPage />} />
                  <Route path="documents" element={<Navigate to="/admin/product-context" replace />} />
                  <Route path="knowledge-base" element={<Navigate to="/admin/product-context" replace />} />
                  <Route path="product-context" element={<ProductContextPage />} />
                  <Route path="rfps" element={<RfpsPage />} />
                  <Route path="compliance" element={<CompliancePage />} />
                  <Route path="compliance/:rfpId" element={<CompliancePage />} />
                  <Route path="gap-analysis" element={<GapAnalysisPage />} />
                  <Route path="users" element={<UsersPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                  <Route path="reports" element={<Navigate to="/admin/rfps" replace />} />
                  <Route path="assistant" element={<Navigate to="/admin" replace />} />
                  <Route path="*" element={<Navigate to="/admin" replace />} />
                </Route>

                {LEGACY_ADMIN_PATHS.map((p) => (
                  <Route key={p} path={`/${p}`} element={<Navigate to={`/admin/${p}`} replace />} />
                ))}
                <Route path="/compliance/:rfpId" element={<LegacyComplianceRedirect />} />
                <Route path="/knowledge-base" element={<Navigate to="/admin/product-context" replace />} />
                <Route path="/documents" element={<Navigate to="/admin/product-context" replace />} />
                <Route path="/reports" element={<Navigate to="/admin/rfps" replace />} />
                <Route path="/assistant" element={<Navigate to="/admin" replace />} />
              </Route>

              <Route path="/app" element={<UserWorkspaceLayout />}>
                <Route index element={<UserDashboardPage />} />
                <Route path="upload" element={<UploadRfpPage />} />
                <Route path="assessments" element={<AssessmentsPage />} />
                <Route path="reports/:rfpId" element={<IntelligenceReportPage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="settings" element={<WorkspaceSettingsPage />} />
                <Route path="assistant" element={<Navigate to="/app" replace />} />
                <Route path="history" element={<Navigate to="/app/assessments" replace />} />
                <Route path="*" element={<Navigate to="/app" replace />} />
              </Route>
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <Toaster richColors position="top-right" toastOptions={{ style: { fontFamily: 'Sora, sans-serif' } }} />
      </AppAuthRoot>
    </QueryClientProvider>
  );
}
