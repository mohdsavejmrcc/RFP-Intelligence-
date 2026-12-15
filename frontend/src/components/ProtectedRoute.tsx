import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { SessionLoader } from './forge';

export function ProtectedRoute({
  permissions = [],
}: {
  permissions?: string[];
}) {
  const { user, loading, hasPermission } = useAuth();
  const location = useLocation();

  if (loading) {
    return <SessionLoader />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  if (permissions.length > 0 && !hasPermission(...permissions)) {
    return <Navigate to="/" replace />;
  }

  return <Outlet />;
}
