import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { activityInvitationsApi } from '../api/activityInvitationsApi.js';
import { isolate } from '@meetingpnt/shared';
import { apiErrorMessage, useTranslation } from '../i18n/index.js';
import { Button } from './ui/Button.js';
import { Card } from './ui/Card.js';
import { PersonNameFields } from './PersonNameFields.js';

interface Props {
  activityId: string;
}

const fieldClass =
  'rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent';

/**
 * Invites someone to this one activity without adding them to the group. Once they have an
 * account they appear in the RSVP dashboard above, tagged as a visitor — so this panel only
 * covers adding them and chasing invitations that haven't been accepted yet.
 */
export function ActivityVisitorsPanel({ activityId }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [open, setOpen] = useState(false);

  const invitationsQuery = useQuery({
    queryKey: ['activities', activityId, 'invitations'],
    queryFn: () => activityInvitationsApi.listPending(activityId),
  });

  const candidatesQuery = useQuery({
    queryKey: ['activities', activityId, 'candidates'],
    queryFn: () => activityInvitationsApi.listCandidates(activityId),
  });

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    setInviting(true);
    try {
      const result = await activityInvitationsApi.invite(activityId, {
        email,
        firstName,
        lastName,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
      });
      const who = `${firstName} ${lastName}`.trim();
      setMessage(
        result.type === 'added'
          ? t('visitors.added', { who: isolate(who) })
          : t('visitors.invited', { who: isolate(who), email: isolate(email) }),
      );
      setEmail('');
      setFirstName('');
      setLastName('');
      setPhone('');
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'rsvps'] });
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'invitations'] });
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'candidates'] });
    } catch (err) {
      setError(apiErrorMessage(err, t('event.visitorFailed')));
    } finally {
      setInviting(false);
    }
  }

  const hasPending = (invitationsQuery.data?.invitations.length ?? 0) > 0;

  // Four fields for something a leader does occasionally — folded away unless they want it, or
  // unless there's an invitation still waiting to be accepted.
  if (!open && !hasPending) {
    return (
      <Button variant="secondary" size="sm" className="mt-3" onClick={() => setOpen(true)}>
        {t('visitors.invite')}
      </Button>
    );
  }

  return (
    <Card className="mt-3">
      <p className="text-sm font-medium text-ink">{t('visitors.invite')}</p>
      <p className="mt-1 text-xs text-ink-secondary">
        {t('visitors.hint')}
      </p>

      <form onSubmit={handleInvite} className="mt-3 flex flex-col gap-2">
        <PersonNameFields
          compact
          className="gap-2"
          people={candidatesQuery.data?.candidates ?? []}
          firstName={firstName}
          lastName={lastName}
          email={email}
          onChange={(fields) => {
            if (fields.firstName !== undefined) setFirstName(fields.firstName);
            if (fields.lastName !== undefined) setLastName(fields.lastName);
            if (fields.email !== undefined) setEmail(fields.email);
            if (fields.phone !== undefined) setPhone(fields.phone);
          }}
        />
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            type="email"
            placeholder="visitor@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            className={fieldClass}
          />
          <input
            type="tel"
            placeholder={t('common.phoneOptional')}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={fieldClass}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={inviting}>
            {inviting ? t('groupDetail.sending') : t('groupDetail.invite')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
            {t('common.close')}
          </Button>
        </div>
      </form>
      {message && <p className="mt-2 text-sm text-tone-success-fg">{message}</p>}
      {error && <p className="mt-2 text-sm text-tone-danger-fg">{error}</p>}

      {invitationsQuery.data && invitationsQuery.data.invitations.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-muted">
            {t('visitors.awaiting')}
          </p>
          {invitationsQuery.data.invitations.map((invitation) => (
            <p key={invitation.id} className="mt-1 text-sm text-ink-secondary">
              {invitation.email}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}
