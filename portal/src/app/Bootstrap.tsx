import { useCallback, useEffect, useState } from 'react';
import { authApi } from '../api/authApi.js';
import { ApiError } from '../api/client.js';
import { Button } from '../components/ui/Button.js';
import { useLocaleSync, useTranslation } from '../i18n/index.js';
import { isMarketingHost } from '../lib/site.js';
import { useAuthStore } from '../store/authStore.js';

/** Attempts a silent refresh via the httpOnly cookie on first load, then renders children. */
export function Bootstrap({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<'checking' | 'unreachable' | 'ready'>('checking');
  const setSession = useAuthStore((s) => s.setSession);
  const clearSession = useAuthStore((s) => s.clearSession);
  const { t } = useTranslation();
  useLocaleSync();

  const check = useCallback(() => {
    setState('checking');
    authApi
      .refresh()
      .then((data) => {
        setSession(data.user, data.accessToken);
        setState('ready');
      })
      .catch((err) => {
        // Only a refusal means signed out; the sign-in page would be a wrong answer to a dead line.
        const refused = err instanceof ApiError && err.status === 401;
        if (refused || isMarketingHost) clearSession();
        setState(refused ? 'ready' : 'unreachable');
      });
  }, [setSession, clearSession]);

  useEffect(() => {
    check();
  }, [check]);

  // The public site must not wait on a sleeping API: it renders at once, and MarketingGate
  // redirects if the session check turns up someone signed in.
  if (isMarketingHost || state === 'ready') return <>{children}</>;

  if (state === 'unreachable') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-ink">{t('common.cantConnect')}</p>
        <Button onClick={check}>{t('common.tryAgain')}</Button>
      </div>
    );
  }

  return <p style={{ padding: 24 }}>{t('common.loading')}</p>;
}
