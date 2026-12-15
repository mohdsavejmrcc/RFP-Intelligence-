import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { SessionLoader } from '../../components/forge';
import { useAuth } from '../../contexts/AuthContext';

/** Landing after Tenneo AuthCallback while local session exchange finishes. */
export function SsoCompletePage() {
  const { user, loading, hasRole } = useAuth();

  useEffect(() => {
    // no-op: bridge in AppAuthRoot performs exchange
  }, []);

  if (loading) {
    return <SessionLoader />;
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  return <Navigate to={hasRole('admin', 'super_admin') ? '/admin' : '/app'} replace />;
}
