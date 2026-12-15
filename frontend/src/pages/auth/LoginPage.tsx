import { FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth as useTenneoAuth } from 'tenneo-auth-plugin';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { AuthShell } from '../../components/forge';
import {
  localLoginEnabled,
  startTenneoSsoLogin,
  tenneoEnabled,
} from '../../config/tenneo';
import { getErrorMessage, useAuth } from '../../contexts/AuthContext';

const DEMO_ACCOUNTS = [
  ['Client', 'client@rfp.local'],
  ['Admin', 'admin@rfp.local'],
] as const;
const DEMO_PASSWORD = 'ChangeMe@12345';

function TenneoSsoButton() {
  const tenneo = useTenneoAuth();
  const [submitting, setSubmitting] = useState(false);

  return (
    <Button
      className="h-12 w-full text-[15px] shadow-md shadow-signal/20"
      size="lg"
      type="button"
      disabled={submitting || tenneo.isLoading}
      onClick={() => {
        void (async () => {
          setSubmitting(true);
          try {
            await startTenneoSsoLogin();
          } catch (error) {
            toast.error(getErrorMessage(error, 'SSO sign-in failed'));
            setSubmitting(false);
          }
        })();
      }}
    >
      {submitting || tenneo.isLoading ? (
        'Redirecting to Tenneo…'
      ) : (
        <>
          <ShieldCheck className="h-5 w-5" aria-hidden />
          Continue with Tenneo SSO
          <ArrowRight className="h-4 w-4 opacity-80" aria-hidden />
        </>
      )}
    </Button>
  );
}

function SsoSignInPanel() {
  return (
    <div className="space-y-5">
      <div className="flex gap-3.5 rounded-xl border border-signal/20 bg-gradient-to-br from-signal-soft/70 via-panel to-paper/60 p-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-signal text-white shadow-sm shadow-signal/30">
          <ShieldCheck className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 pt-0.5">
          <p className="text-sm font-semibold text-text">Secure organisation login</p>
          <p className="mt-1 text-xs leading-relaxed text-mute">
            Same account as Tenneo / Trust Fence. This app does not store your SSO password.
          </p>
        </div>
      </div>
      {tenneoEnabled ? <TenneoSsoButton /> : <SsoButtonPlaceholder />}
      <ul className="space-y-2 px-1 text-xs text-mute">
        <li className="flex gap-2">
          <span className="font-mono text-signal">1</span>
          Redirect to Tenneo to verify your identity
        </li>
        <li className="flex gap-2">
          <span className="font-mono text-signal">2</span>
          Return here with access to your workspace
        </li>
      </ul>
    </div>
  );
}

function SsoButtonPlaceholder() {
  return (
    <Button
      className="w-full"
      size="lg"
      type="button"
      variant="dark"
      onClick={() =>
        toast.message('SSO ready in UI', {
          description:
            'Add VITE_TENNEO_API_BASE_URL, VITE_TENNEO_AUTH_SERVER_URL and VITE_TENNEO_TENANT_CODE in frontend/.env to enable live login.',
        })
      }
    >
      Continue with Tenneo SSO
    </Button>
  );
}

export function LoginPage() {
  const { user, loading, login, hasRole } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const ssoOnly = tenneoEnabled;
  const showLocalLogin = localLoginEnabled && !ssoOnly;

  if (!loading && user) {
    return <Navigate to={hasRole('admin', 'super_admin') ? '/admin' : '/app'} replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const loggedIn = await login(email, password);
      toast.success('Welcome back');
      const isAdmin = loggedIn.role === 'admin' || loggedIn.role === 'super_admin';
      navigate(isAdmin ? '/admin' : '/app');
    } catch (error) {
      toast.error(getErrorMessage(error, 'Login failed'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      compact={ssoOnly}
      title={ssoOnly ? 'Welcome' : 'Sign in'}
      description={
        ssoOnly
          ? 'Sign in once with Tenneo to open your RFP workspace.'
          : 'Use your email and password.'
      }
      footer={
        ssoOnly ? (
          <p className="text-center text-xs leading-relaxed">
            Secured with <span className="font-medium text-text">Tenneo Trust Fence</span> SSO
          </p>
        ) : undefined
      }
    >
      {ssoOnly ? (
        <SsoSignInPanel />
      ) : (
        <form className="space-y-5" onSubmit={onSubmit}>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="password">Password</Label>
              <Link className="text-xs font-medium text-signal hover:text-signal-ink" to="/forgot-password">
                Forgot password?
              </Link>
            </div>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <Button className="w-full" size="lg" disabled={submitting} type="submit">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      )}

      {showLocalLogin && import.meta.env.DEV ? (
        <div className="mt-8 rounded-xl border border-dashed border-line bg-paper/60 p-3.5">
          <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-mute">
            Local demo — one click sign-in
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {DEMO_ACCOUNTS.map(([label, demoEmail]) => (
              <button
                key={demoEmail}
                type="button"
                disabled={submitting}
                onClick={() => {
                  setEmail(demoEmail);
                  setPassword(DEMO_PASSWORD);
                  void (async () => {
                    setSubmitting(true);
                    try {
                      const loggedIn = await login(demoEmail, DEMO_PASSWORD);
                      toast.success('Welcome back');
                      const isAdmin =
                        loggedIn.role === 'admin' || loggedIn.role === 'super_admin';
                      navigate(isAdmin ? '/admin' : '/app');
                    } catch (error) {
                      toast.error(getErrorMessage(error, 'Login failed'));
                    } finally {
                      setSubmitting(false);
                    }
                  })();
                }}
                className="rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-medium shadow-sm transition-colors hover:border-signal hover:text-signal disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2.5 font-mono text-[10px] text-mute">
            Password for all: {DEMO_PASSWORD}
          </p>
        </div>
      ) : null}
    </AuthShell>
  );
}