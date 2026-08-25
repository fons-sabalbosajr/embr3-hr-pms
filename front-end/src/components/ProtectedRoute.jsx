import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import useAuth from '../hooks/useAuth';

const ProtectedRoute = ({ children, requiredPermissions = [], developerOnly = false }) => {
  const { user, hasPermission, isDeveloper } = useAuth();
  const location = useLocation();

  if (!user) {
    // Redirect them to the /login page, but save the current location they were
    // trying to go to when they were redirected. This allows us to send them
    // along to that page after they login, which is a nicer user experience
    // than dropping them off on the home page.
    return <Navigate to="/admin" state={{ from: location }} replace />;
  }

  // TEMPORARY PAYROLL RESTRICTION:
  // Payroll is restricted to Developer access while the module is under development.
  // HR access will be enabled after Payroll validation and stabilization.
  if (developerOnly && !isDeveloper) {
    return <Navigate to="/unauthorized" replace />;
  }

  const isAuthorized = hasPermission(requiredPermissions);

  if (!isAuthorized) {
    return <Navigate to="/unauthorized" replace />;
  }

  return children;
};

export default ProtectedRoute;
