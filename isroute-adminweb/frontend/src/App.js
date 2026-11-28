import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import PrivateRoute from './components/PrivateRoute';

import Sidebar from './components/Sidebar';
import TopBar from './components/TopBar';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import DescriptiveAnalyticsPage from './pages/DescriptiveAnalyticsPage';
import CrimeManagementPage from './pages/CrimeManagementPage';
import FabricatedReportReviewsPage from './pages/FabricatedReportReviewsPage';
import MapViewPage from './pages/MapViewPage';
import ManageTanodPage from './pages/ManageTanodPage';
import ActivityLogsPage from './pages/ActivityLogsPage';
import ManageBarangayAdminsPage from './pages/ManageBarangayAdminsPage';
import BarangayBoundariesPage from './pages/BarangayBoundariesPage';
import { ROLES, isAdminRole, dashboardPathForRole } from './utils/roles';

import './App.css';

/* ── Shared authenticated layout ─────────────────────────────────────────────
 *  Sidebar (left) + TopBar (top-right header) + page content
 * ─────────────────────────────────────────────────────────────────────────── */
function AppLayout({ children }) {
  const { admin, assignedBarangayPsgc, isBrgyAdmin } = useAuth();
  return (
    <div key={[admin?.id, assignedBarangayPsgc].join('/')} className="flex min-h-screen">
      <Sidebar />
      <div className="flex-1 flex flex-col bg-transparent min-h-screen">
        <TopBar />
        <div className="flex-1 overflow-y-auto">
          {isBrgyAdmin && !assignedBarangayPsgc && (
            <p role="status" className="mx-6 mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              Your account has no assigned barangay boundary. Contact your Super Admin for access to incident records.
            </p>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/* ── Send authenticated users to their role-specific dashboard ───────────── */
function HomeRedirect() {
  const { token, role, restoring } = useAuth();

  if (restoring) return null;
  if (!token || !isAdminRole(role)) return <Navigate to="/login" replace />;

  return <Navigate to={dashboardPathForRole(role)} replace />;
}

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <Router>
          <Routes>
            {/* Public */}
            <Route path="/login" element={<LoginPage />} />

            {/* Protected — all share the same AppLayout */}
            {/* Legacy entry point: send the user to their role dashboard. This
                prevents a Super Admin from landing on the Barangay Admin
                dashboard via a bookmarked URL. */}
            <Route
              path="/dashboard"
              element={
                <PrivateRoute>
                  <HomeRedirect />
                </PrivateRoute>
              }
            />

            {/* Role-specific dashboard entry points */}
            <Route
              path="/brgy-admin/dashboard"
              element={
                <PrivateRoute requireRole={ROLES.BRGY_ADMIN}>
                  <AppLayout><DashboardPage /></AppLayout>
                </PrivateRoute>
              }
            />

            {/* Super Admin — Descriptive Analytics only */}
            <Route
              path="/super-admin/dashboard"
              element={
                <PrivateRoute requireSuper>
                  <AppLayout><DescriptiveAnalyticsPage /></AppLayout>
                </PrivateRoute>
              }
            />

            <Route
              path="/incidents"
              element={
                <PrivateRoute>
                  <AppLayout><CrimeManagementPage /></AppLayout>
                </PrivateRoute>
              }
            />

            <Route path="/incidents/:incidentId" element={<PrivateRoute><AppLayout><CrimeManagementPage /></AppLayout></PrivateRoute>} />

            <Route
              path="/fabricated-reports"
              element={<PrivateRoute requireRole={ROLES.BRGY_ADMIN}><AppLayout><FabricatedReportReviewsPage /></AppLayout></PrivateRoute>}
            />

            <Route
              path="/map"
              element={
                <PrivateRoute>
                  <AppLayout><MapViewPage /></AppLayout>
                </PrivateRoute>
              }
            />

            <Route
              path="/tanod-accounts"
              element={
                <PrivateRoute>
                  <AppLayout><ManageTanodPage /></AppLayout>
                </PrivateRoute>
              }
            />

            {/* Manage Barangay Accounts — Super Admin only */}
            <Route
              path="/brgy-admins"
              element={
                <PrivateRoute requireSuper>
                  <AppLayout><ManageBarangayAdminsPage /></AppLayout>
                </PrivateRoute>
              }
            />

            <Route
              path="/activity-logs"
              element={
                <PrivateRoute>
                  <AppLayout><ActivityLogsPage /></AppLayout>
                </PrivateRoute>
              }
            />

            <Route path="/barangay-boundaries" element={<PrivateRoute requireSuper><AppLayout><BarangayBoundariesPage /></AppLayout></PrivateRoute>} />

            {/* Fallback — restores the role-correct dashboard or login */}
            <Route path="/" element={<HomeRedirect />} />
            <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </Router>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
