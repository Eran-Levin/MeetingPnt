import { isolate, type CompanyInvitePreview } from '@meetingpnt/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../api/authApi.js';
import { companiesApi } from '../api/companiesApi.js';
import { AppLogo } from '../components/AppLogo.js';
import { Button } from '../components/ui/Button.js';
import { Card } from '../components/ui/Card.js';
import { TextField } from '../components/ui/TextField.js';
import { apiErrorMessage, useLocale, useTranslation } from '../i18n/index.js';
import { useAuthStore } from '../store/authStore.js';

/**
 * Sign-up on the web: a group leader on their own, or someone a tour company invited
 * (`?company=<token>`). Members never come through here — they arrive by a group invitation.
 */
export function RegisterPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const token = params.get('company');

  // The form is prefilled from the invitation, so it waits for it.
  const invite = useQuery({
    queryKey: ['company-invite', token],
    queryFn: () => companiesApi.previewInvite(token!),
    enabled: !!token,
    retry: false,
  });

  if (token && !invite.data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-surface-sunken px-4">
        <Card className="w-full max-w-sm">
          <AppLogo size={48} className="mb-4" />
          <p className="text-sm text-ink-secondary">
            {invite.error
              ? apiErrorMessage(invite.error, t('common.somethingWentWrong'))
              : t('portal.invite.checking')}
          </p>
        </Card>
      </div>
    );
  }

  return <RegisterForm token={token} invite={invite.data} />;
}

function RegisterForm({ token, invite }: { token: string | null; invite?: CompanyInvitePreview }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const [firstName, setFirstName] = useState(invite?.firstName ?? '');
  const [lastName, setLastName] = useState(invite?.lastName ?? '');
  const [email, setEmail] = useState(invite?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(t('auth.register.passwordsDiffer'));
      return;
    }
    setSubmitting(true);
    try {
      const data = await authApi.register({
        firstName,
        lastName,
        email,
        password,
        ...(token ? { companyInviteToken: token } : { asLeader: true }),
        locale,
      });
      setSession(data.user, data.accessToken);
      navigate('/');
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-sunken px-4 py-8">
      <Card className="w-full max-w-sm">
        <Link to="/" aria-label={t('portal.register.backHome')}>
          <AppLogo size={48} className="mb-1" />
        </Link>
        <h1 className="text-2xl font-semibold text-ink">
          {invite
            ? t('portal.companyJoin.title', { company: isolate(invite.companyName) })
            : t('portal.register.title')}
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          {invite
            ? t(
                invite.kind === 'staff'
                  ? 'portal.companyJoin.subtitleStaff'
                  : 'portal.companyJoin.subtitleLeader',
                { company: isolate(invite.companyName) },
              )
            : t('portal.register.subtitle')}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <TextField
            label={t('common.firstName')}
            required
            autoComplete="given-name"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
          />
          <TextField
            label={t('common.lastName')}
            required
            autoComplete="family-name"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
          />
          <TextField
            label={t('common.email')}
            type="email"
            required
            autoComplete="email"
            readOnly={!!invite}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <TextField
            label={t('common.password')}
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            placeholder={t('auth.register.passwordPlaceholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label={t('auth.register.confirmPassword')}
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          {error && <p className="text-sm text-tone-danger-fg">{error}</p>}
          <Button type="submit" disabled={submitting} className="mt-1 w-full">
            {submitting
              ? t('auth.register.submitting')
              : invite
                ? t('portal.companyJoin.submit')
                : t('portal.register.submit')}
          </Button>
        </form>

        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="text-accent-text hover:underline">
            {t('portal.register.haveAccount')}
          </Link>
        </p>
      </Card>
    </div>
  );
}
