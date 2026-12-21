import type {
  GroupChatMode,
  GroupMemberWithUser,
  GroupStatus,
  InviteCandidate,
} from '@meetingpnt/shared';
import { formatActivityWhen, isolate } from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { activitiesApi } from '../../api/activitiesApi.js';
import { apiErrorMessage, useLocale, useTranslation } from '../../i18n/index.js';
import { groupsApi } from '../../api/groupsApi.js';
import { invitationsApi } from '../../api/invitationsApi.js';
import { GroupChatPanel } from '../../components/GroupChatPanel.js';
import { Avatar } from '../../components/ui/Avatar.js';
import { Badge } from '../../components/ui/Badge.js';
import { Button } from '../../components/ui/Button.js';
import { Card } from '../../components/ui/Card.js';
import { PageContainer } from '../../components/ui/PageContainer.js';
import { Select } from '../../components/ui/Select.js';
import { EmptyState, SkeletonRows } from '../../components/ui/Skeleton.js';
import { TextField } from '../../components/ui/TextField.js';
import { useToast } from '../../components/ui/Toast.js';
import { MultiDayActions } from '../../components/MultiDayActions.js';
import { PersonNameFields } from '../../components/PersonNameFields.js';
import { TimeZoneField } from '../../components/TimeZoneField.js';
import { addPeople, contactOf, fullName } from '../../lib/addPeople.js';
import { useAuthStore } from '../../store/authStore.js';

const CHAT_MODES: GroupChatMode[] = ['two_way', 'announcements'];

export function GroupDetailPage() {
  const { t } = useTranslation();
  const showToast = useToast();
  const locale = useLocale();
  const { id } = useParams<{ id: string }>();
  const groupId = id!;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const [deleting, setDeleting] = useState(false);

  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [selected, setSelected] = useState<InviteCandidate[]>([]);
  const [partySize, setPartySize] = useState(1);
  const [partyName, setPartyName] = useState('');
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const groupQuery = useQuery({
    queryKey: ['groups', groupId],
    queryFn: () => groupsApi.get(groupId),
  });
  const membersQuery = useQuery({
    queryKey: ['groups', groupId, 'members'],
    queryFn: () => groupsApi.listMembers(groupId),
  });
  const invitationsQuery = useQuery({
    queryKey: ['groups', groupId, 'invitations'],
    queryFn: () => invitationsApi.listPending(groupId),
  });
  const multiDayQuery = useQuery({
    queryKey: ['groups', groupId, 'multi-day-events'],
    queryFn: () => activitiesApi.listMultiDay(groupId),
  });
  const activitiesQuery = useQuery({
    queryKey: ['groups', groupId, 'activities'],
    queryFn: () => activitiesApi.list(groupId),
  });

  const isLeader = groupQuery.data?.group.leaderId === currentUser?.id;

  const candidatesQuery = useQuery({
    queryKey: ['groups', groupId, 'candidates'],
    queryFn: () => invitationsApi.listCandidates(groupId),
    enabled: isLeader,
  });

  function refreshRoster() {
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'members'] });
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'invitations'] });
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'candidates'] });
  }

  // A party hangs off one person, so it is only offered while at most one is being added.
  const partyDetails = (): { partySize?: number; partyName?: string } =>
    partySize > 1 && selected.length <= 1
      ? { partySize, ...(partyName.trim() ? { partyName: partyName.trim() } : {}) }
      : {};

  async function addSelected() {
    const party = partyDetails();
    const outcome = await addPeople(selected, (person) =>
      invitationsApi
        .invite(groupId, { ...contactOf(person), ...party })
        .then((result) => ({ emailFailed: result.type === 'added' && result.emailFailed })),
    );
    const [only] = outcome.added;
    const done =
      outcome.added.length === 1
        ? t('groupPage.added', { who: isolate(fullName(only!)) })
        : outcome.added.length > 1
          ? t('people.addedMany', { count: outcome.added.length })
          : null;
    const partyNote =
      done && party.partySize ? t('groupPage.partyNote', { count: party.partySize - 1 }) : null;
    setInviteMessage([done, partyNote].filter(Boolean).join(' ') || null);
    const problems = [
      ...(outcome.unmailed.length
        ? [
            t('people.emailFailed', {
              who: outcome.unmailed.map((p) => isolate(fullName(p))).join(', '),
            }),
          ]
        : []),
      ...outcome.failed.map(({ person, error }) =>
        t('people.addFailed', {
          who: isolate(fullName(person)),
          reason: apiErrorMessage(error, t('groupPage.inviteFailed')),
        }),
      ),
    ];
    setInviteError(problems.join(' ') || null);
    // Whoever couldn't be added stays picked, ready to try again.
    setSelected(outcome.failed.map((f) => f.person));
    if (outcome.failed.length === 0) {
      setPartySize(1);
      setPartyName('');
    }
    refreshRoster();
  }

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setInviteMessage(null);
    setInviteError(null);
    if (selected.length > 0 && (firstName.trim() || lastName.trim())) {
      setInviteError(t('people.finishPick'));
      return;
    }
    setInviting(true);
    try {
      if (selected.length > 0) {
        await addSelected();
        return;
      }
      const result = await invitationsApi.invite(groupId, {
        email,
        firstName,
        lastName,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...partyDetails(),
      });
      const who = `${firstName} ${lastName}`.trim();
      const partyNote = partySize > 1 ? t('groupPage.partyNote', { count: partySize - 1 }) : '';
      setInviteMessage(
        [
          result.type === 'added'
            ? t('groupPage.added', { who: isolate(who) })
            : t('groupPage.invited', { who: isolate(who), email: isolate(email) }),
          partyNote,
        ]
          .filter(Boolean)
          .join(' '),
      );
      if (result.type === 'added' && result.emailFailed) {
        setInviteError(t('people.emailFailed', { who: isolate(who) }));
      }
      setEmail('');
      setFirstName('');
      setLastName('');
      setPhone('');
      setPartySize(1);
      setPartyName('');
      refreshRoster();
    } catch (err) {
      setInviteError(apiErrorMessage(err, t('groupPage.inviteFailed')));
    } finally {
      setInviting(false);
    }
  }

  async function handleRemoveMember(member: GroupMemberWithUser) {
    const confirmed = window.confirm(
      t('groupPage.confirmRemove', {
        name: isolate(member.user.name),
        group: isolate(groupQuery.data?.group.name ?? ''),
      }),
    );
    if (!confirmed) return;
    await groupsApi.removeMember(groupId, member.userId);
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'members'] });
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'candidates'] });
  }

  async function handleRevoke(invitationId: string) {
    await invitationsApi.revoke(invitationId);
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'invitations'] });
  }

  async function handlePublishSeries(seriesId: string) {
    const { invited } = await activitiesApi.publishSeries(seriesId);
    if (invited > 0) showToast(t('publishToast.invited', { count: invited }));
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'activities'] });
  }

  async function handlePublishMultiDay(multiDayEventId: string) {
    const { invited } = await activitiesApi.publishMultiDay(multiDayEventId);
    if (invited > 0) showToast(t('publishToast.invited', { count: invited }));
    queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'activities'] });
  }

  async function handleStatusChange(status: GroupStatus) {
    await groupsApi.update(groupId, { status });
    queryClient.invalidateQueries({ queryKey: ['groups', groupId] });
    queryClient.invalidateQueries({ queryKey: ['groups'] });
  }

  async function handleChatModeChange(chatMode: GroupChatMode) {
    await groupsApi.update(groupId, { chatMode });
    queryClient.invalidateQueries({ queryKey: ['groups', groupId] });
  }

  async function handleTimeZoneChange(timeZone: string | null) {
    try {
      await groupsApi.update(groupId, { timeZone });
      queryClient.invalidateQueries({ queryKey: ['groups', groupId] });
      queryClient.invalidateQueries({ queryKey: ['groups', groupId, 'activities'] });
    } catch (err) {
      showToast(apiErrorMessage(err, t('timeZone.saveFailed')));
    }
  }

  async function handleDeleteGroup() {
    const confirmed = window.confirm(
      t('groupPage.confirmDelete', { name: isolate(groupQuery.data?.group.name ?? '') }),
    );
    if (!confirmed) return;
    setDeleting(true);
    try {
      await groupsApi.remove(groupId);
      queryClient.invalidateQueries({ queryKey: ['groups'] });
      navigate('/groups');
    } finally {
      setDeleting(false);
    }
  }

  const members = membersQuery.data?.members ?? [];
  // Party members are shown grouped under their party (rep marked) rather than flattened into
  // the plain roster — the route isn't secret and "who's travelling together" is useful context.
  const partylessMembers = members.filter((m) => !m.party);
  const partyOrder: string[] = [];
  const partyMembersById = new Map<string, typeof members>();
  for (const member of members) {
    if (!member.party) continue;
    if (!partyMembersById.has(member.party.id)) {
      partyOrder.push(member.party.id);
      partyMembersById.set(member.party.id, []);
    }
    partyMembersById.get(member.party.id)!.push(member);
  }
  const activities = activitiesQuery.data?.activities ?? [];
  const standaloneActivities = activities.filter((a) => !a.seriesId && !a.multiDayEventId);
  const seriesGroups = new Map<string, typeof standaloneActivities>();
  const multiDayGroups = new Map<string, typeof standaloneActivities>();
  for (const activity of activities) {
    if (activity.multiDayEventId) {
      multiDayGroups.set(activity.multiDayEventId, [
        ...(multiDayGroups.get(activity.multiDayEventId) ?? []),
        activity,
      ]);
    } else if (activity.seriesId) {
      seriesGroups.set(activity.seriesId, [...(seriesGroups.get(activity.seriesId) ?? []), activity]);
    }
  }
  const multiDayEvents = new Map(
    (multiDayQuery.data?.multiDayEvents ?? []).map((event) => [event.id, event]),
  );

  return (
    <PageContainer wide>
      <Link to="/groups" className="text-sm text-accent-text hover:underline">
        <span aria-hidden="true" className="inline-block rtl:rotate-180">←</span>{' '}
        {t('tabs.groups')}
      </Link>

      <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink">
            {groupQuery.data?.group.name ?? '…'}
          </h1>
          {groupQuery.data?.group.description && (
            <p className="mt-1 text-sm text-ink-secondary">{groupQuery.data.group.description}</p>
          )}
        </div>
        {groupQuery.data && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {/* Open groups say nothing — a badge reading "planned" on every group was noise.
                Closed is the only state worth announcing, because it changes what the page is:
                a record rather than a plan. For a guide it's the end of the trip. */}
            {groupQuery.data.group.status === 'completed' && (
              <span className="rounded-full bg-tone-neutral-bg px-2.5 py-0.5 text-xs font-medium text-tone-neutral-fg">
                {t('groupPage.closed')}
              </span>
            )}
            {isLeader &&
              (groupQuery.data.group.status === 'completed' ? (
                <Button variant="secondary" size="sm" onClick={() => handleStatusChange('planned')}>
                  {t('groupPage.reopen')}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleStatusChange('completed')}
                >
                  {t('groupPage.close')}
                </Button>
              ))}
            {isLeader && (
              <Select
                value={groupQuery.data.group.chatMode}
                onChange={(e) => handleChatModeChange(e.target.value as GroupChatMode)}
                className="py-1.5"
              >
                {CHAT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode === 'two_way' ? t('groupPage.chatTwoWay') : t('groupPage.chatAnnouncements')}
                  </option>
                ))}
              </Select>
            )}
            {isLeader && (
              <TimeZoneField
                ariaLabel={t('timeZone.label')}
                value={groupQuery.data.group.timeZone}
                inheritedZone={currentUser?.timeZone}
                onChange={handleTimeZoneChange}
                className="max-w-56 py-1.5"
              />
            )}
            {isLeader && (
              <Button variant="danger" size="sm" disabled={deleting} onClick={handleDeleteGroup}>
                {deleting ? t('groupPage.deleting') : t('groupPage.delete')}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* Who's in the group and what they're booked onto are the two halves of planning, and on a
          browser there's room to hold both in view at once. */}
      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
        <section>
          <h2 className="text-lg font-semibold text-ink">
            {t('groupPage.roster')}{' '}
            <span className="text-sm font-normal text-ink-muted">{members.length}</span>
          </h2>

          {membersQuery.isLoading ? (
            <div className="mt-3">
              <SkeletonRows rows={3} />
            </div>
          ) : members.length > 0 ? (
            <Card className="mt-3 divide-y divide-line p-0">
              {partylessMembers.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  isLeader={isLeader}
                  isGroupLeader={member.userId === groupQuery.data?.group.leaderId}
                  onRemove={() => handleRemoveMember(member)}
                />
              ))}
              {partyOrder.map((partyId) => {
                const partyMembers = partyMembersById.get(partyId)!;
                const rep = partyMembers.find((m) => m.party?.isRep);
                return (
                  <div key={partyId} className="bg-surface-sunken/40 py-1">
                    <p className="px-4 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
                      {rep?.party?.name ?? t('groupPage.partyOf', { count: partyMembers.length })}
                    </p>
                    {partyMembers.map((member) => (
                      <MemberRow
                        key={member.id}
                        member={member}
                        isLeader={isLeader}
                        isGroupLeader={member.userId === groupQuery.data?.group.leaderId}
                        onRemove={() => handleRemoveMember(member)}
                        indented
                        isRep={member.party?.isRep}
                      />
                    ))}
                  </div>
                );
              })}
            </Card>
          ) : (
            <div className="mt-3">
              <EmptyState
                headline={t('groupPage.emptyHeadline')}
                body={isLeader ? t('groupPage.emptyBody') : undefined}
              />
            </div>
          )}

          {isLeader && (
            <Card className="mt-3">
              {/* The leader already knows who they're adding, so the roster is complete from the
                  moment the invitation goes out rather than after the invitee signs up. */}
              <form onSubmit={handleInvite} className="flex flex-col gap-3">
                <PersonNameFields
                  className="gap-3"
                  people={candidatesQuery.data?.candidates ?? []}
                  selected={selected}
                  onSelectedChange={setSelected}
                  firstName={firstName}
                  lastName={lastName}
                  onChange={(fields) => {
                    if (fields.firstName !== undefined) setFirstName(fields.firstName);
                    if (fields.lastName !== undefined) setLastName(fields.lastName);
                    if (fields.email !== undefined) setEmail(fields.email);
                    if (fields.phone !== undefined) setPhone(fields.phone);
                  }}
                />
                {/* Picked people bring their own details; these are for someone new. */}
                {selected.length === 0 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <TextField
                      label={t('common.email')}
                      type="email"
                      placeholder="member@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                    <TextField
                      label={t('common.phoneOptional')}
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                )}
                {selected.length <= 1 && (
                  <>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <TextField
                        label={t('groupPage.partySize')}
                        type="number"
                        min={1}
                        value={partySize}
                        onChange={(e) => setPartySize(Math.max(1, Number(e.target.value) || 1))}
                      />
                      {partySize > 1 && (
                        <TextField
                          label={t('groupPage.partyName')}
                          placeholder={t('groupPage.partyNamePlaceholder')}
                          value={partyName}
                          onChange={(e) => setPartyName(e.target.value)}
                        />
                      )}
                    </div>
                    {partySize > 1 && (
                      <p className="text-xs text-ink-muted">
                        {t('groupPage.partyHint', { count: partySize - 1 })}
                      </p>
                    )}
                  </>
                )}
                <Button type="submit" disabled={inviting} className="self-start">
                  {inviting
                    ? t('groupDetail.sending')
                    : selected.length > 0
                      ? t('people.add', { count: selected.length })
                      : t('groupPage.inviteMember')}
                </Button>
              </form>
              {inviteMessage && (
                <p className="mt-2 text-sm text-tone-success-fg">{inviteMessage}</p>
              )}
              {inviteError && <p className="mt-2 text-sm text-tone-danger-fg">{inviteError}</p>}
            </Card>
          )}

          {isLeader && invitationsQuery.data && invitationsQuery.data.invitations.length > 0 && (
            <Card className="mt-3 divide-y divide-line p-0">
              <p className="px-4 py-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
                {t('groupPage.pending')}
              </p>
              {invitationsQuery.data.invitations.map((invitation) => (
                <div key={invitation.id} className="flex items-center justify-between px-4 py-3">
                  <span className="text-sm text-ink-secondary">{invitation.email}</span>
                  <Button variant="ghost" size="sm" onClick={() => handleRevoke(invitation.id)}>
                    {t('groupPage.revoke')}
                  </Button>
                </div>
              ))}
            </Card>
          )}
        </section>

        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-ink">{t('groupDetail.activities')}</h2>
            {isLeader && (
              <div className="flex gap-2">
                <Link to={`/groups/${groupId}/multi-day/new`}>
                  <Button size="sm" variant="secondary">
                    {t('groupDetail.newMultiDay')}
                  </Button>
                </Link>
                <Link to={`/groups/${groupId}/activities/new`}>
                  <Button size="sm">{t('groupDetail.newActivity')}</Button>
                </Link>
              </div>
            )}
          </div>

          {activitiesQuery.isLoading ? (
            <div className="mt-3">
              <SkeletonRows rows={4} />
            </div>
          ) : activities.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                headline={t('groupDetail.nothingScheduledYet')}
                body={isLeader ? t('groupPage.planBody') : undefined}
              />
            </div>
          ) : (
            <div className="mt-3 flex flex-col gap-3">
              {standaloneActivities.map((activity) => (
                <Link key={activity.id} to={`/activities/${activity.id}`}>
                  <Card className="flex flex-wrap items-center justify-between gap-2 transition-shadow hover:shadow-md">
                    <span className="font-medium text-ink">{activity.title}</span>
                    <span className="flex items-center gap-2 text-sm text-ink-secondary">
                      {formatActivityWhen(activity.startAt, activity.endAt, activity.allDay, locale, activity.effectiveTimeZone)}
                      <Badge status={activity.status} />
                    </span>
                  </Card>
                </Link>
              ))}

              {[...multiDayGroups.entries()].map(([multiDayEventId, days]) => {
                const draftCount = days.filter((d) => d.status === 'draft').length;
                return (
                  <Card key={multiDayEventId}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-ink">
                        {multiDayEvents.get(multiDayEventId)?.title ?? days[0]!.title}{' '}
                        <span className="font-normal text-ink-muted">
                          {t('groupDetail.multiDayDays', { count: days.length })}
                        </span>
                      </p>
                      {isLeader && draftCount > 0 && (
                        <Button size="sm" onClick={() => handlePublishMultiDay(multiDayEventId)}>
                          {t('groupPage.publishAll', { count: draftCount })}
                        </Button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-col divide-y divide-line">
                      {days.map((activity) => (
                        <Link
                          key={activity.id}
                          to={`/activities/${activity.id}`}
                          className="flex items-center justify-between gap-2 py-2 text-sm hover:text-accent-text"
                        >
                          <span>{activity.title}</span>
                          <span className="flex items-center gap-2 text-ink-secondary">
                            {formatActivityWhen(activity.startAt, activity.endAt, activity.allDay, locale, activity.effectiveTimeZone)}
                            <Badge status={activity.status} />
                          </span>
                        </Link>
                      ))}
                    </div>
                    {isLeader && multiDayEvents.has(multiDayEventId) && (
                      <MultiDayActions event={multiDayEvents.get(multiDayEventId)!} days={days} />
                    )}
                  </Card>
                );
              })}

              {[...seriesGroups.entries()].map(([seriesId, occurrences]) => {
                const draftCount = occurrences.filter((o) => o.status === 'draft').length;
                return (
                  <Card key={seriesId}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium text-ink">
                        {occurrences[0]!.title}{' '}
                        <span className="font-normal text-ink-muted">
                          {t('groupPage.recurring', { count: occurrences.length })}
                        </span>
                      </p>
                      {isLeader && draftCount > 0 && (
                        <Button size="sm" onClick={() => handlePublishSeries(seriesId)}>
                          {t('groupPage.publishAll', { count: draftCount })}
                        </Button>
                      )}
                    </div>
                    <div className="mt-2 flex flex-col divide-y divide-line">
                      {occurrences.map((activity) => (
                        <Link
                          key={activity.id}
                          to={`/activities/${activity.id}`}
                          className="flex items-center justify-between py-2 text-sm hover:text-accent-text"
                        >
                          <span>
                            {formatActivityWhen(activity.startAt, activity.endAt, activity.allDay, locale, activity.effectiveTimeZone)}
                          </span>
                          <Badge status={activity.status} />
                        </Link>
                      ))}
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {groupQuery.data && (
        <GroupChatPanel
          groupId={groupId}
          chatMode={groupQuery.data.group.chatMode}
          isLeader={isLeader}
        />
      )}
    </PageContainer>
  );
}

function MemberRow({
  member,
  isLeader,
  isGroupLeader,
  onRemove,
  indented,
  isRep,
}: {
  member: GroupMemberWithUser;
  isLeader: boolean;
  isGroupLeader: boolean;
  onRemove: () => void;
  indented?: boolean;
  isRep?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div
      className={`flex items-center justify-between gap-3 px-4 py-3 ${indented ? 'ps-8' : ''}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={member.user.name} uri={member.user.avatarUrl} size={36} />
        <div className="min-w-0 text-sm">
        <p className="flex items-center gap-2 truncate text-ink">
          {member.user.name}
          {isRep && (
            <span className="rounded-full bg-tone-neutral-bg px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-tone-neutral-fg">
              {t('groupPage.rep')}
            </span>
          )}
        </p>
        <p className="truncate text-ink-muted">
          {member.user.isPlaceholder ? (
            t('groupPage.noAccount')
          ) : (
            <>
              {member.user.email}
              {member.user.phone && (
                <>
                  {' · '}
                  <a
                    href={`tel:${member.user.phone}`}
                    dir="ltr"
                    className="text-ink-secondary hover:text-accent-text hover:underline"
                  >
                    {member.user.phone}
                  </a>
                </>
              )}
            </>
          )}
        </p>
        </div>
      </div>
      {isLeader && !isGroupLeader && (
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {t('groupPage.remove')}
        </Button>
      )}
    </div>
  );
}
