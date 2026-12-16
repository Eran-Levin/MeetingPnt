import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/authApi.js';
import { AppLogo } from '../components/AppLogo.js';
import { Button } from '../components/ui/Button.js';
import { Card } from '../components/ui/Card.js';
import { TextField } from '../components/ui/TextField.js';
import { apiErrorMessage, useTranslation } from '../i18n/index.js';

/** Where the link in the reset email lands. Signed in or not — it is usually another device. */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [linkFailed, setLinkFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== repeat) {
      setError(t('passwordReset.mismatch'));
      return;
    }
    setSubmitting(true);
    try {
      await authApi.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
      setLinkFailed(err instanceof Error && 'code' in err && err.code === 'reset_link_invalid');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-sunken px-4">
      <Card className="w-full max-w-sm">
        <AppLogo size={48} className="mb-1" />
        {done ? (
          <>
            <h1 className="text-2xl font-semibold text-ink">{t('passwordReset.doneTitle')}</h1>
            <p role="status" className="mt-2 text-sm text-ink-secondary">
              {t('passwordReset.doneBody')}
            </p>
            <Link to="/login" className="mt-5 inline-block text-sm font-medium text-accent-text underline">
              {t('auth.login.signIn')}
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-ink">{t('passwordReset.resetTitle')}</h1>
            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
              <TextField
                label={t('passwordReset.newPassword')}
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <TextField
                label={t('passwordReset.confirmPassword')}
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value)}
              />
              {error && (
                <p role="alert" className="text-sm text-tone-danger-fg">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={submitting || !token} className="w-full">
                {submitting ? t('passwordReset.saving') : t('passwordReset.save')}
              </Button>
            </form>
            {linkFailed && (
              <p className="mt-4 text-center text-sm">
                <Link to="/forgot-password" className="text-accent-text hover:underline">
                  {t('passwordReset.askAgain')}
                </Link>
              </p>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
