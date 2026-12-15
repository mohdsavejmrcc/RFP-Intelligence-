import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { logout as tenneoPluginLogout } from 'tenneo-auth-plugin';
import * as authService from '../services/auth.service';
import { getAccessToken, getErrorMessage } from '../services/api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<void>;
  hasPermission: (...permissions: string[]) => boolean;
  hasRole: (...roles: string[]) => boolean;
  applySessionUser: (user: User | null) => void;
  clearSessionUser: () => void;
  setBootstrapping: (value: boolean) => void;
  tenneoMode: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({
  children,
  tenneoMode = false,
}: {
  children: ReactNode;
  tenneoMode?: boolean;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapping, setBootstrappingState] = useState(tenneoMode);

  const applySessionUser = useCallback((next: User | null) => {
    setUser(next);
  }, []);

  const clearSessionUser = useCallback(() => {
    setUser(null);
  }, []);

  const setBootstrapping = useCallback((value: boolean) => {
    setBootstrappingState(value);
    if (!value) setLoading(false);
  }, []);

  const refreshMe = useCallback(async () => {
    if (!getAccessToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await authService.getMe();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tenneoMode) return;
    void refreshMe();
  }, [refreshMe, tenneoMode]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await authService.login(email, password);
    setUser(result.user);
    return result.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      setUser(null);
      if (tenneoMode) {
        try {
          await tenneoPluginLogout();
        } catch {
          // local clear already done
        }
      }
    }
  }, [tenneoMode]);

  const hasPermission = useCallback(
    (...permissions: string[]) => {
      if (!user) return false;
      return permissions.every((p) => user.permissions.includes(p));
    },
    [user]
  );

  const hasRole = useCallback(
    (...roles: string[]) => {
      if (!user) return false;
      return roles.includes(user.role);
    },
    [user]
  );

  const value = useMemo(
    () => ({
      user,
      loading: loading || bootstrapping,
      login,
      logout,
      refreshMe,
      hasPermission,
      hasRole,
      applySessionUser,
      clearSessionUser,
      setBootstrapping,
      tenneoMode,
    }),
    [
      user,
      loading,
      bootstrapping,
      login,
      logout,
      refreshMe,
      hasPermission,
      hasRole,
      applySessionUser,
      clearSessionUser,
      setBootstrapping,
      tenneoMode,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { getErrorMessage };
