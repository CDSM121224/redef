import React from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  ROLES,
  normalizeRole,
  isAdminRole,
  dashboardPathForRole,
} from '../utils/roles';

/**
 * PrivateRoute — guards authenticated routes.
 * Props:
 *   children       - the page to render
 *   requireRole    - optional string; if set, only users with this role may access
 *   requireSuper   - if true, only 'super_admin' may access
 */
const PrivateRoute = ({ children, requireRole, requireSuper }) => {
  const { token, role, restoring } = useAuth();
  const currentRole = normalizeRole(role);
  const dashboardPath = dashboardPathForRole(currentRole);

  if (restoring) return null;

  if (!token || !isAdminRole(currentRole)) {
    return <Navigate to="/login" replace />;
  }

  if (requireSuper && currentRole !== ROLES.SUPER_ADMIN) {
    return <Navigate to={dashboardPath} replace />;
  }

  if (requireRole) {
    const requiredRole = normalizeRole(requireRole);
    if (!requiredRole || currentRole !== requiredRole) {
      return <Navigate to={dashboardPath} replace />;
    }
  }

  return children;
};

export default PrivateRoute;
