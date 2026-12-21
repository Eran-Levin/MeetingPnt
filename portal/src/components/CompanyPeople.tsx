import { isolate, type CompanyPerson } from '@meetingpnt/shared';
import { useState } from 'react';
import type { CompanyPeopleApi } from '../api/companiesApi.js';
import { apiErrorMessage, useTranslation } from '../i18n/index.js';
import { Avatar } from './ui/Avatar.js';
import { Badge } from './ui/Badge.js';
import { Button } from './ui/Button.js';
import { TextField } from './ui/TextField.js';

interface Props {
  people: CompanyPerson[];
  api: CompanyPeopleApi;
  emptyText: string;
  addLabel: string;
  confirmRemove: (name: string) => string;
  onChanged: () => void;
}

/** One company list — office staff or leaders — with the form that adds to it. */
export function CompanyPeople({
  people,
  api,
  emptyText,
  addLabel,
  confirmRemove,
  onChanged,
}: Props) {
  const { t } = useTranslation();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      setNotice(await action());
      onChanged();
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
    } finally {
      setBusy(false);
    }
  }

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      const result = await api.add({ firstName, lastName, email });
      const who = isolate(`${firstName} ${lastName}`.trim());
      setFirstName('');
      setLastName('');
      setEmail('');
      if (result.outcome === 'invited') {
        return t('companyPeople.invited', { who, email: isolate(email) });
      }
      return t(result.emailFailed ? 'companyPeople.emailFailed' : 'companyPeople.added', { who });
    });
  }

  function handleResend(person: CompanyPerson) {
    void run(async () => {
      await api.resend(person.id);
      return t('companyPeople.resent', { email: isolate(person.email) });
    });
  }

  function handleRemove(person: CompanyPerson) {
    const name = isolate(`${person.firstName} ${person.lastName}`.trim());
    if (!window.confirm(confirmRemove(name))) return;
    void run(async () => {
      await api.remove(person.id);
      return null;
    });
  }

  return (
    <div>
      {people.length === 0 ? (
        <p className="py-2 text-sm text-ink-muted">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-line">
          {people.map((person) => {
            const name = `${person.firstName} ${person.lastName}`.trim();
            return (
              <li key={person.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
                <Avatar name={name} uri={person.avatarUrl} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">
                    <bdi>{name}</bdi>
                  </span>
                  <span className="block truncate text-xs text-ink-secondary">{person.email}</span>
                </span>
                <Badge status={person.status} />
                {person.status === 'invited' && (
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => handleResend(person)}>
                    {t('companyPeople.resend')}
                  </Button>
                )}
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => handleRemove(person)}>
                  {t('companyPeople.remove')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={handleAdd} className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-4">
        <TextField
          label={t('common.firstName')}
          required
          value={firstName}
          onChange={(e) => setFirstName(e.target.value)}
        />
        <TextField
          label={t('common.lastName')}
          required
          value={lastName}
          onChange={(e) => setLastName(e.target.value)}
        />
        <TextField
          label={t('common.email')}
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" disabled={busy}>
          {addLabel}
        </Button>
      </form>
      {notice && <p className="mt-2 text-sm text-ink-secondary">{notice}</p>}
      {error && <p className="mt-2 text-sm text-tone-danger-fg">{error}</p>}
    </div>
  );
}
