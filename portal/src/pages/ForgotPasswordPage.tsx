import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi } from '../api/authApi.js';
import { AppLogo } from '../components/AppLogo.js';
import { Button } from '../components/ui/Button.js';
import { Card } from '../components/ui/Card.js';
import { TextField } from '../components/ui/TextField.js';
import { apiErrorMessage, useTranslation } from '../i18n/index.js';

/** Asking for a reset link. The answer is the same whether or not the address has an account. */
export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-sunken px-4">
      <Card className="w-full max-w-sm">
        <AppLogo size={48} className="mb-1" />
        {sent ? (
          <>
            <h1 className="text-2xl font-semibold text-ink">{t('passwordReset.sentTitle')}</h1>
            <p role="status" className="mt-2 text-sm text-ink-secondary">
              {t('passwordReset.sentBody')}
            </p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold text-ink">{t('passwordReset.forgotTitle')}</h1>
            <p className="mt-1 text-sm text-ink-secondary">{t('passwordReset.forgotBody')}</p>
            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
              <TextField
                label={t('common.email')}
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              {error && (
                <p role="alert" className="text-sm text-tone-danger-fg">
                  {error}
                </p>
              )}
              <Button type="submit" disabled={submitting} className="w-full">
                {submitting ? t('passwordReset.sending') : t('passwordReset.send')}
              </Button>
            </form>
          </>
        )}
        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="text-accent-text hover:underline">
            {t('passwordReset.backToLogin')}
          </Link>
        </p>
      </Card>
    </div>
  );
}
