import {
  AuthProvider as TenneoAuthProvider,
  useAuth as useTenneoAuth,
} from 'tenneo-auth-plugin';
import { useEffect, useRef, type ReactNode } from 'react';
import {
  ensureTenneoHostConfig,
  getTenneoProviderProps,
  tenneoEnabled,
} from '../config/tenneo';
import { AuthProvider, useAuth } from '../contexts/AuthContext';
import * as authService from '../services/auth.service';
import { getAccessToken } from '../services/api';

/**
 * When Tenneo has an access token, exchange it once for a local API session
 * so existing RBAC (/auth/me, permissions) keeps working.
 */
function TenneoSessionBridge() {
  const tenneo = useTenneoAuth();
  const { applySessionUser, clearSessionUser, setBootstrapping } = useAuth();
  const exchanging = useRef(false);
  const lastToken = useRef<string | null>(null);

  useEffect(() => {
    if (tenneo.isLoading) {
      setBootstrapping(true);
      return;
    }

    const run = async () => {
      if (!tenneo.isAuthenticated || !tenneo.accessToken) {
        lastToken.current = null;
        // Fall back to local JWT if present (hybrid / leftover session).
        if (getAccessToken()) {
          try {
            const me = await authService.getMe();
            applySessionUser(me);
          } catch {
            clearSessionUser();
          }
        } else {
          clearSessionUser();
        }
        setBootstrapping(false);
        return;
      }

      if (exchanging.current || lastToken.current === tenneo.accessToken) {
        setBootstrapping(false);
        return;
      }

      exchanging.current = true;
      setBootstrapping(true);
      try {
        const session = await authService.exchangeTenneoSession(tenneo.accessToken);
        lastToken.current = tenneo.accessToken;
        applySessionUser(session.user);
      } catch {
        clearSessionUser();
        lastToken.current = null;
      } finally {
        exchanging.current = false;
        setBootstrapping(false);
      }
    };

    void run();
  }, [
    tenneo.isLoading,
    tenneo.isAuthenticated,
    tenneo.accessToken,
    applySessionUser,
    clearSessionUser,
    setBootstrapping,
  ]);

  return null;
}

export function AppAuthRoot({ children }: { children: ReactNode }) {
  if (!tenneoEnabled) {
    return <AuthProvider>{children}</AuthProvider>;
  }

  ensureTenneoHostConfig();
  const providerProps = getTenneoProviderProps();

  return (
    <TenneoAuthProvider {...providerProps}>
      <AuthProvider tenneoMode>
        <TenneoSessionBridge />
        {children}
      </AuthProvider>
    </TenneoAuthProvider>
  );
}
