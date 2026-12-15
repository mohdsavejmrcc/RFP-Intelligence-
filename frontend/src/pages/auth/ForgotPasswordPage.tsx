import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { AuthShell } from '../../components/forge';
import { getErrorMessage } from '../../contexts/AuthContext';
import * as authService from '../../services/auth.service';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const result = await authService.forgotPassword(email);
      setResetToken(result.resetToken);
      toast.success('If the account exists, reset instructions were generated');
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title="Forgot password"
      description="Enter your email to generate a reset token."
      footer={
        <Link className="font-medium text-signal hover:text-signal-ink" to="/login">
          ← Back to sign in
        </Link>
      }
    >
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
        <Button className="w-full" size="lg" disabled={submitting} type="submit">
          {submitting ? 'Submitting…' : 'Continue'}
        </Button>
      </form>

      {resetToken ? (
        <div className="mt-6 rounded-lg border border-warn/30 bg-warn-soft p-4 text-sm text-warn">
          <div className="font-medium">Development reset token</div>
          <div className="mt-2 break-all font-mono text-xs text-text">{resetToken}</div>
          <Link
            className="mt-3 inline-block font-medium text-signal hover:text-signal-ink"
            to={`/reset-password?token=${encodeURIComponent(resetToken)}`}
          >
            Open reset form →
          </Link>
        </div>
      ) : null}
    </AuthShell>
  );
}
