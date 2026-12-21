import { Link, useLocation } from 'react-router-dom';
import { authApi } from '../api/authApi.js';
import { canLead, LOCALES, type Locale } from '@meetingpnt/shared';
import { usersApi } from '../api/usersApi.js';
import { useTranslation } from '../i18n/index.js';
import { useAuthStore } from '../store/authStore.js';
import { AppLogo } from './AppLogo.js';
import { TimeZoneField } from './TimeZoneField.js';

/** Each language is named in itself — someone who can't read the current UI language can still find theirs. */
const LANGUAGE_NAMES: Record<Locale, string> = { en: 'English', he: 'עברית' };

export function AppHeader() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);
  const setUser = useAuthStore((s) => s.setUser);
  const { pathname } = useLocation();

  async function handleLocale(locale: Locale) {
    const { user: updated } = await usersApi.setLocale(locale);
    setUser(updated);
  }

  async function handleTimeZone(timeZone: string) {
    const { user: updated } = await usersApi.setTimeZone(timeZone);
    setUser(updated);
  }

  async function handleLogout() {
    await authApi.logout();
    clearSession();
  }

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
        <Link to="/" className="flex items-center gap-2 font-semibold text-ink">
          <AppLogo size={28} />
          MeetingPnt
        </Link>

        <nav className="flex items-center gap-1">
          {canLead(user?.role) && (
            <>
              <NavLink to="/groups" active={pathname.startsWith('/groups')}>
                {t('tabs.groups')}
              </NavLink>
              {/* The list is /activities and a single one is /activities/:id, so one prefix
                  lights the tab from either. */}
              <NavLink to="/activities" active={pathname.startsWith('/activities')}>
                {t('groupDetail.activities')}
              </NavLink>
              <NavLink to="/analysis" active={pathname.startsWith('/analysis')}>
                {t('portal.nav.analysis')}
              </NavLink>
            </>
          )}
          {user?.role === 'operator' && (
            <NavLink to="/operator/leaders" active={pathname.startsWith('/operator')}>
              {t('leaderList.nav')}
            </NavLink>
          )}
          {user?.role === 'admin' && (
            <>
              <NavLink to="/admin/users" active={pathname.startsWith('/admin/users')}>
                {t('portal.nav.users')}
              </NavLink>
              <NavLink to="/admin/companies" active={pathname.startsWith('/admin/companies')}>
                {t('companies.nav')}
              </NavLink>
            </>
          )}
        </nav>

        <div className="ms-auto flex items-center gap-4">
          {user && (
            <select
              aria-label={t('account.language')}
              value={user.locale}
              onChange={(e) => handleLocale(e.target.value as Locale)}
              className="rounded border border-line bg-surface px-2 py-1 text-sm text-ink-secondary"
            >
              {LOCALES.map((l) => (
                <option key={l} value={l}>
                  {LANGUAGE_NAMES[l]}
                </option>
              ))}
            </select>
          )}
          {/* The leader's default zone: groups and events inherit it unless they set their own. */}
          {(user?.role === 'leader' || user?.role === 'operator') && (
            <TimeZoneField
              ariaLabel={t('timeZone.label')}
              value={user.timeZone}
              inherits={false}
              onChange={(zone) => zone && handleTimeZone(zone)}
              className="max-w-52 border-line bg-surface px-2 py-1 text-ink-secondary"
            />
          )}
          <span className="text-sm text-ink-secondary">{user?.name}</span>
          <button
            onClick={handleLogout}
            className="text-sm font-medium text-ink-secondary hover:text-ink"
          >
            {t('account.logOut')}
          </button>
        </div>
      </div>
    </header>
  );
}

/** Which section you're in should be visible without reading the URL. */
function NavLink({
  to,
  active,
  children,
}: {
  to: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-accent-surface text-accent-text'
          : 'text-ink-secondary hover:bg-surface-sunken hover:text-ink'
      }`}
    >
      {children}
    </Link>
  );
}
