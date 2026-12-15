import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { SessionLoader } from './forge';

/** Restricts admin panel routes to admin / super_admin roles. */
export function AdminRoute() {
  const { user, loading, hasRole } = useAuth();

  if (loading) {
    return <SessionLoader />;
  }

  if (!user) return <Navigate to="/login" replace />;

  if (!hasRole('admin', 'super_admin')) {
    return <Navigate to="/app" replace />;
  }

  return <Outlet />;
}
