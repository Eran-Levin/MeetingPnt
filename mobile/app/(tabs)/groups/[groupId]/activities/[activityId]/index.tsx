import type { LocationSnapshotWithUser, MeetingPoint, RsvpStatus } from '@meetingpnt/shared';
import {
  formatActivityWhen,
  isLeaderBroadcasting,
  isolate,
} from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { activitiesApi } from '../../../../../../src/api/activitiesApi';
import { activityInvitationsApi } from '../../../../../../src/api/activityInvitationsApi';
import { attendanceApi } from '../../../../../../src/api/attendanceApi';
import { groupsApi } from '../../../../../../src/api/groupsApi';
import { locationsApi } from '../../../../../../src/api/locationsApi';
import { apiErrorMessage, useLocale, useTranslation } from '../../../../../../src/i18n';
import { meetingPointsApi } from '../../../../../../src/api/meetingPointsApi';
import { rsvpsApi } from '../../../../../../src/api/rsvpsApi';
import { CurrentPointCard } from '../../../../../../src/features/activity/CurrentPointCard';
import { MeetingPointEditor } from '../../../../../../src/features/activity/MeetingPointEditor';
import { MemberPanel } from '../../../../../../src/features/activity/MemberPanel';
import { RollCallList } from '../../../../../../src/features/activity/RollCallList';
import { RouteList } from '../../../../../../src/features/activity/RouteList';
import { VisitorInvite } from '../../../../../../src/features/activity/VisitorInvite';
import { faceScanAvailable } from '../../../../../../src/features/faceScan/FaceCamera';
import { markAttendance, sendPendingMarks, usePendingMarks, withPending } from '../../../../../../src/services/pendingMarks';
import { getCurrentLocationSnapshot, watchPosition } from '../../../../../../src/services/location';
import { useAuthStore } from '../../../../../../src/store/authStore';
import {
  Avatar,
  Badge,
  Button,
  ButtonRow,
  Card,
  Pill,
  Row,
  Screen,
  Section,
  color,
  space,
  text,
} from '../../../../../../src/ui';

/** How long ago a position was captured, in the words you'd use out loud. */
function describeAge(capturedAt: string, t: TFunction): string {
  const minutes = Math.round((Date.now() - new Date(capturedAt).getTime()) / 60_000);
  if (minutes < 1) return t('age.justNow');
  if (minutes === 1) return t('age.minuteAgo');
  if (minutes < 60) return t('age.minutesAgo', { count: minutes });
  const hours = Math.round(minutes / 60);
  return hours === 1 ? t('age.hourAgo') : t('age.hoursAgo', { count: hours });
}

function mapsLinkFor(location: { lat: number; lng: number }): string {
  return `https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}`;
}

export default function ActivityDetailScreen() {
  const { t } = useTranslation();
  const locale = useLocale();
  const age = (capturedAt: string) => describeAge(capturedAt, t);
  const { groupId, activityId } = useLocalSearchParams<{ groupId: string; activityId: string }>();
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  const [note, setNote] = useState('');
  const [myStatus, setMyStatus] = useState<RsvpStatus | null>(null);
  const [rsvpMessage, setRsvpMessage] = useState<string | null>(null);
  const [omwMessage, setOmwMessage] = useState<string | null>(null);
  const [omwSubmitting, setOmwSubmitting] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const [leaveMessage, setLeaveMessage] = useState<string | null>(null);

  // "Where are you?" — the member's side of it.
  const [leaderLocation, setLeaderLocation] = useState<LocationSnapshotWithUser | null>(null);
  const [askMessage, setAskMessage] = useState<string | null>(null);
  const [askSubmitting, setAskSubmitting] = useState(false);

  // "Follow me" — the leader's side.
  const [broadcastUntil, setBroadcastUntil] = useState<string | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [broadcastBusy, setBroadcastBusy] = useState(false);

  // Meeting point editor — doubles as "change the current one" and "move the group on".
  const [mpMode, setMpMode] = useState<null | 'edit' | 'next'>(null);
  const [mpLabel, setMpLabel] = useState('');
  const [mpUrl, setMpUrl] = useState('');
  const [mpTime, setMpTime] = useState<Date | null>(null);
  const [showMpPicker, setShowMpPicker] = useState(false);
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpSubmitting, setMpSubmitting] = useState(false);

  const [visitorEmail, setVisitorEmail] = useState('');
  const [visitorFirstName, setVisitorFirstName] = useState('');
  const [visitorLastName, setVisitorLastName] = useState('');
  const [visitorPhone, setVisitorPhone] = useState('');
  const [visitorMessage, setVisitorMessage] = useState<string | null>(null);
  const [visitorSubmitting, setVisitorSubmitting] = useState(false);

  const activityQuery = useQuery({
    queryKey: ['activities', activityId],
    queryFn: () => activitiesApi.get(activityId),
    // While an event is running, poll — otherwise a member sitting on this screen would never
    // learn the leader had started sharing their position, since nothing else refetches it.
    refetchInterval: (query) =>
      query.state.data?.activity.status === 'in_progress' ? 30_000 : false,
  });
  const groupQuery = useQuery({
    queryKey: ['groups', groupId],
    queryFn: () => groupsApi.get(groupId),
  });
  const isLeader = groupQuery.data?.group.leaderId === user?.id;
  const activity = activityQuery.data?.activity;
  const running = activity?.status === 'in_progress';

  const meetingPointsQuery = useQuery({
    queryKey: ['activities', activityId, 'meeting-points'],
    queryFn: () => meetingPointsApi.list(activityId),
  });
  const meetingPoints = meetingPointsQuery.data?.meetingPoints ?? [];
  // Where the group is, straight from the activity. Not "the newest point" — the leader may have
  // planned the whole route on the Web, in which case the newest point is the last stop of the day.
  const currentPoint: MeetingPoint | undefined = meetingPoints.find(
    (mp) => mp.id === activity?.currentMeetingPointId,
  );
  const earlierPoints = meetingPoints.filter(
    (mp) => mp.arrivedAt !== null && mp.id !== currentPoint?.id,
  );
  // The stop "Next meeting point" will pre-fill from, if the leader planned one. Never the current
  // stop: until the first move the group is at the first one without an arrival on record.
  const nextPlanned: MeetingPoint | undefined = meetingPoints.find(
    (mp) => mp.arrivedAt === null && mp.id !== currentPoint?.id,
  );

  const rollCallQuery = useQuery({
    queryKey: ['meeting-points', currentPoint?.id, 'roll-call'],
    queryFn: () => attendanceApi.rollCall(currentPoint!.id),
    enabled: isLeader && !!currentPoint,
  });
  const pendingMarks = usePendingMarks((s) => (currentPoint ? s.marks[currentPoint.id] : undefined));
  const marksStuck = usePendingMarks((s) => s.stuck);
  const rollCall = withPending(rollCallQuery.data?.entries ?? [], pendingMarks);

  // The server's view of whether sharing is on, which survives closing the screen. Locally held
  // state only tracks it between renders.
  const broadcasting = isLeaderBroadcasting(broadcastUntil ?? activity?.leaderBroadcastUntil);

  // Members follow a live broadcast by polling. The server stores a fix at most every 30 seconds,
  // so there is nothing to gain from a socket here — and mobile has no socket client, which is a
  // dependency and a reconnect lifecycle not worth adding to read one moving pin.
  const leaderLocationQuery = useQuery({
    queryKey: ['activities', activityId, 'leader-location'],
    queryFn: () => locationsApi.getLeaderLocation(activityId),
    enabled: !isLeader && broadcasting,
    refetchInterval: 20_000,
  });
  const liveLeaderLocation = leaderLocationQuery.data?.location ?? null;

  const myRsvpQuery = useQuery({
    queryKey: ['activities', activityId, 'rsvp', 'me'],
    queryFn: () => rsvpsApi.getMine(activityId),
    enabled: !isLeader,
  });

  // Members see who else is coming — names only, never the leader's roll call.
  const attendeesQuery = useQuery({
    queryKey: ['activities', activityId, 'attendees'],
    queryFn: () => rsvpsApi.attendees(activityId),
    enabled: !isLeader,
  });
  // Re-asked whenever the group moves on, since the leader can re-mark me Here at a stop.
  const haveILeftQuery = useQuery({
    queryKey: ['activities', activityId, 'left', activity?.currentMeetingPointId],
    queryFn: () => attendanceApi.haveILeft(activityId),
    enabled: !isLeader && running,
  });
  useEffect(() => {
    if (myRsvpQuery.data?.rsvp) setMyStatus(myRsvpQuery.data.rsvp.status);
  }, [myRsvpQuery.data]);

  function refreshRollCall() {
    queryClient.invalidateQueries({ queryKey: ['meeting-points', currentPoint?.id, 'roll-call'] });
  }

  async function handleRsvp(status: RsvpStatus) {
    setRsvpMessage(null);
    const { rsvp } = await rsvpsApi.upsert(activityId, {
      status: status as 'approved' | 'declined',
      note: note || undefined,
    });
    setMyStatus(rsvp.status);
    setRsvpMessage(
      rsvp.status === 'approved' ? t('event.markedApproved') : t('event.markedDeclined'),
    );
    queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'attendees'] });
    queryClient.invalidateQueries({ queryKey: ['activities', 'mine'] });
  }

  async function handleLeave() {
    setLeaveMessage(null);
    setLeaveBusy(true);
    try {
      await attendanceApi.leave(activityId);
      await haveILeftQuery.refetch();
    } catch (err) {
      setLeaveMessage(apiErrorMessage(err, t('memberPanel.leaveFailed')));
    } finally {
      setLeaveBusy(false);
    }
  }

  async function handleStart() {
    await activitiesApi.start(activityId);
    queryClient.invalidateQueries({ queryKey: ['activities', activityId] });
  }

  async function handleEnd() {
    await activitiesApi.end(activityId);
    queryClient.invalidateQueries({ queryKey: ['activities', activityId] });
  }

  /** A thread with one person. Car-sharing, "I'll wait by the gate" — things the whole group
   * doesn't need and the group chat buries. */
  function openDirectChat(userId: string) {
    router.push(`/dm/${userId}`);
  }

  async function handleMarkAttendance(userId: string, status: 'present' | 'absent') {
    if (!currentPoint || !user) return;
    const shown = rollCall.find((e) => e.user.id === userId)?.attendance ?? null;
    await markAttendance(queryClient, user.id, currentPoint.id, userId, status, shown);
  }

  /** Answering on a member's behalf — they told the leader in person or by phone. */
  async function handleRsvpForMember(userId: string, status: 'approved' | 'declined') {
    await rsvpsApi.setForUser(activityId, userId, { status });
    refreshRollCall();
    queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'rsvps'] });
  }

  /**
   * 'edit' changes the stop the group is standing at. 'next' moves them on: pre-filled from the
   * planned stop when the leader mapped the route out in advance, blank when they're improvising
   * past the end of the plan. Either way the leader can change anything before confirming —
   * the plan said the market at 11, they actually got there at 11:40 by the other entrance.
   */
  function openEditor(mode: 'edit' | 'next') {
    const source = mode === 'edit' ? currentPoint : nextPlanned;
    if (source) {
      setMpLabel(source.label ?? '');
      setMpUrl(source.googleMapsUrl);
      setMpTime(mode === 'edit' && source.time ? new Date(source.time) : null); // arriving now
    } else {
      setMpLabel('');
      setMpUrl('');
      setMpTime(null); // no time means "now"
    }
    setMpError(null);
    setMpMode(mode);
  }

  /** The leader is usually standing at the new meeting point, so their own GPS is the fastest way in. */
  async function useCurrentLocation() {
    setMpError(null);
    const location = await getCurrentLocationSnapshot();
    if (!location) {
      setMpError(t('event.locationForCurrent'));
      return;
    }
    setMpUrl(`https://www.google.com/maps/@${location.lat.toFixed(6)},${location.lng.toFixed(6)},17z`);
  }

  /** Opens Maps so they can search for somewhere they aren't standing, then paste the link back. */
  async function openGoogleMaps() {
    const query = mpLabel.trim();
    await Linking.openURL(
      query
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
        : 'https://www.google.com/maps',
    );
  }

  async function pasteLink() {
    const copied = (await Clipboard.getStringAsync())?.trim();
    if (!copied) {
      setMpError(t('event.clipboardEmpty'));
      return;
    }
    setMpError(null);
    setMpUrl(copied);
  }

  async function handleSaveMeetingPoint() {
    if (!mpUrl.trim()) return;
    setMpError(null);
    setMpSubmitting(true);
    try {
      const dto = {
        label: mpLabel || undefined,
        googleMapsUrl: mpUrl,
        time: mpTime ? mpTime.toISOString() : undefined,
      };
      // Advancing is a single call: the server applies these edits to the planned stop (or
      // creates one if the plan has run out) and moves the group's position in the same step.
      if (mpMode === 'edit' && currentPoint) await meetingPointsApi.update(currentPoint.id, dto);
      else {
        // The next stop expects whoever was here at this one, so the marks have to get there first.
        await sendPendingMarks(queryClient);
        if (currentPoint && usePendingMarks.getState().marks[currentPoint.id]) {
          setMpError(t('rollCall.notSentYet'));
          return;
        }
        await meetingPointsApi.advance(activityId, dto);
      }

      setMpMode(null);
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'meeting-points'] });
      queryClient.invalidateQueries({ queryKey: ['activities', activityId] });
    } catch (err) {
      setMpError(
        apiErrorMessage(err, t('event.mapsLinkBad')),
      );
    } finally {
      setMpSubmitting(false);
    }
  }

  async function handleOnMyWay() {
    setOmwMessage(null);
    setOmwSubmitting(true);
    try {
      const location = await getCurrentLocationSnapshot();
      if (!location) {
        setOmwMessage(t('event.omwNoPermission'));
        return;
      }
      const { snapshot } = await locationsApi.submitOmw(activityId, location);
      setOmwMessage(
        snapshot.etaSeconds != null
          ? t('event.omwShared', { minutes: Math.round(snapshot.etaSeconds / 60) })
          : t('event.omwNoEta'),
      );
    } catch {
      setOmwMessage(t('event.omwFailed'));
    } finally {
      setOmwSubmitting(false);
    }
  }

  async function handleRequestLocation(userId: string) {
    await locationsApi.requestPing(activityId, userId);
  }

  // While the leader is broadcasting, feed the server fixes. Tied to `broadcasting` so it starts
  // and stops with the lease, and torn down on unmount — leaving the screen stops the watch, and
  // the lease then lapses on the server rather than sharing on invisibly.
  useEffect(() => {
    if (!isLeader || !broadcasting) return;
    let subscription: Awaited<ReturnType<typeof watchPosition>> = null;
    let cancelled = false;

    (async () => {
      subscription = await watchPosition((point) => {
        locationsApi.sendBroadcastFix(activityId, point).catch(() => {
          // A dropped fix is not worth interrupting the leader over: the next one is seconds away,
          // and if they stop for good the lease is what ends the broadcast.
        });
      });
      if (cancelled) {
        subscription?.remove();
        subscription = null;
      } else if (!subscription) {
        setBroadcastError(t('event.broadcastNoPermission'));
      }
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [isLeader, broadcasting, activityId]);

  async function handleToggleBroadcast() {
    setBroadcastError(null);
    setBroadcastBusy(true);
    try {
      if (broadcasting) {
        await locationsApi.stopBroadcast(activityId);
        setBroadcastUntil(null);
      } else {
        const { until } = await locationsApi.startBroadcast(activityId);
        setBroadcastUntil(until);
      }
      queryClient.invalidateQueries({ queryKey: ['activities', activityId] });
    } catch (err) {
      setBroadcastError(
        apiErrorMessage(err, t('event.broadcastFailed')),
      );
    } finally {
      setBroadcastBusy(false);
    }
  }

  async function handleAskLeader() {
    setAskMessage(null);
    setAskSubmitting(true);
    try {
      const result = await locationsApi.askLeader(activityId);
      setLeaderLocation(result.location);
      if (!result.location) {
        setAskMessage(t('event.askedWaiting'));
      } else if (result.notified) {
        // A position exists but it's old enough that we disturbed the leader for a fresh one.
        setAskMessage(t('event.askedLast', { age: age(result.location.capturedAt) }));
      } else {
        setAskMessage(t('event.askedShared', { age: age(result.location.capturedAt) }));
      }
    } catch (err) {
      setAskMessage(
        apiErrorMessage(err, t('event.askFailed')),
      );
    } finally {
      setAskSubmitting(false);
    }
  }

  async function handleInviteVisitor() {
    if (!visitorEmail.trim() || !visitorFirstName.trim() || !visitorLastName.trim()) return;
    setVisitorMessage(null);
    setVisitorSubmitting(true);
    try {
      const result = await activityInvitationsApi.invite(activityId, {
        email: visitorEmail,
        firstName: visitorFirstName,
        lastName: visitorLastName,
        ...(visitorPhone.trim() ? { phone: visitorPhone.trim() } : {}),
      });
      const who = `${visitorFirstName} ${visitorLastName}`.trim();
      setVisitorMessage(
        result.type === 'added'
          ? t('event.visitorAdded', { who: isolate(who) })
          : t('event.visitorInvited', { who: isolate(who) }),
      );
      setVisitorEmail('');
      setVisitorFirstName('');
      setVisitorLastName('');
      setVisitorPhone('');
      refreshRollCall();
    } catch {
      setVisitorMessage(t('event.visitorFailed'));
    } finally {
      setVisitorSubmitting(false);
    }
  }

  if (!activity) return <Screen title="…">{null}</Screen>;

  const attendees = attendeesQuery.data?.attendees ?? [];

  return (
    <Screen
      title={activity.title}
      subtitle={formatActivityWhen(activity.startAt, activity.endAt, activity.allDay, locale, activity.effectiveTimeZone)}
      bottomInset={80}
    >
      <View style={styles.status}>
        <Badge status={activity.status} />
        {/* Chat lives on the event now: for a member a conversation is nearly always about a
            specific one — where are you, I'm running late — and this is the screen they're on. */}
        <Pressable
          style={styles.chat}
          onPress={() => router.push(`/(tabs)/groups/${groupId}/chat`)}
        >
          <Text style={[text.body, { color: color.accentText }]}>{t('event.groupChat')}</Text>
        </Pressable>
      </View>

      {activity.description && <Text style={[text.body, styles.desc]}>{activity.description}</Text>}

      {/* Running an event is these two decisions: move the group on, or finish. They sit at the
          top so a leader holding a phone one-handed can reach both. */}
      {isLeader && mpMode === null && (
        <View style={styles.controls}>
          {activity.status === 'published' && (
            <ButtonRow>
              <Button label={t('calendar.startActivity')} onPress={handleStart} grow />
              <Button
                label={t('calendar.endActivity')}
                onPress={handleEnd}
                variant="secondary"
                grow
              />
            </ButtonRow>
          )}
          {running && (
            <>
              <ButtonRow>
                <Button
                  label={t('event.nextMeetingPoint')}
                  onPress={() => openEditor('next')}
                  grow
                />
                <Button
                label={t('calendar.endActivity')}
                onPress={handleEnd}
                variant="secondary"
                grow
              />
              </ButtonRow>
              {nextPlanned && (
                <Text style={[text.secondary, styles.planned]}>
                  {t('event.nextPlanned', { label: nextPlanned.label || t('event.aStop') })}
                </Text>
              )}

              {/* "Follow me" — the flag a guide holds up. Separate from moving the group on: this
                  says where I am right now, not where everyone should end up. */}
              <Button
                label={
                  broadcastBusy
                    ? t('event.oneMoment')
                    : broadcasting
                      ? t('event.stopSharing')
                      : t('event.shareLive')
                }
                onPress={handleToggleBroadcast}
                busy={broadcastBusy}
                variant={broadcasting ? 'primary' : 'secondary'}
                style={styles.broadcast}
              />
              {broadcasting && (
                <Text style={[text.secondary, styles.planned]}>
                  {t('event.broadcastingNote')}
                </Text>
              )}
              {broadcastError && (
                <Text style={[text.secondary, styles.planned]}>{broadcastError}</Text>
              )}
            </>
          )}
        </View>
      )}

      {activity.status === 'completed' && (
        <Text style={[text.secondary, styles.planned]}>
          {t('event.ended')}
        </Text>
      )}

      {/* `onOnMyWay` isn't gated on the event running: a member sets off for the 06:30 meetup
          well before the leader taps start, and that's exactly when sharing an ETA matters. */}
      <Section label={currentPoint ? t('event.whereToGoNow') : t('common.meetingPoint')}>
        <CurrentPointCard
          point={currentPoint}
          plannedCount={meetingPoints.length}
          isLeader={!!isLeader}
          onEdit={() => openEditor('edit')}
          onOnMyWay={myStatus === 'approved' && !haveILeftQuery.data?.left ? handleOnMyWay : undefined}
          omwBusy={omwSubmitting}
          message={omwMessage}
          timeZone={activity.effectiveTimeZone}
        />
      </Section>

      {isLeader && mpMode !== null && (
        <MeetingPointEditor
          mode={mpMode}
          nextPlanned={nextPlanned}
          label={mpLabel}
          onLabelChange={setMpLabel}
          url={mpUrl}
          onUrlChange={setMpUrl}
          time={mpTime}
          onTimeChange={setMpTime}
          showPicker={showMpPicker}
          onShowPicker={setShowMpPicker}
          onUseCurrentLocation={useCurrentLocation}
          onOpenMaps={openGoogleMaps}
          onPasteLink={pasteLink}
          onSave={handleSaveMeetingPoint}
          onCancel={() => setMpMode(null)}
          submitting={mpSubmitting}
          error={mpError}
        />
      )}

      {isLeader && currentPoint && (
        <RollCallList
          entries={rollCall}
          narrowed={earlierPoints.length > 0}
          unsent={marksStuck && !!pendingMarks}
          onScan={
            faceScanAvailable
              ? () => router.push(`/(tabs)/groups/${groupId}/activities/${activityId}/scan`)
              : undefined
          }
          onMark={handleMarkAttendance}
          onLocate={handleRequestLocation}
          onRsvpFor={handleRsvpForMember}
          onMessage={openDirectChat}
        />
      )}

      {!isLeader && activity.status !== 'draft' && (
        <MemberPanel
          status={myStatus}
          note={note}
          onNoteChange={setNote}
          onRsvp={handleRsvp}
          message={rsvpMessage}
          running={running}
          broadcasting={broadcasting}
          liveLeaderLocation={liveLeaderLocation}
          askedLeaderLocation={leaderLocation}
          onAskLeader={handleAskLeader}
          askBusy={askSubmitting}
          askMessage={askMessage}
          hasLeft={haveILeftQuery.data?.left ?? false}
          onLeave={handleLeave}
          leaveBusy={leaveBusy}
          leaveMessage={leaveMessage}
          describeAge={age}
          mapsLinkFor={mapsLinkFor}
        />
      )}

      {/* Who else is coming. Names only — attendance is the leader's view. Tapping someone opens
          a thread with just them, which is where sorting a lift belongs: the group chat is for
          the whole group, and two people arranging a car aren't. */}
      {!isLeader && activity.status !== 'draft' && (
        <Section label={t('event.coming', { count: attendees.length })}>
          {attendees.length > 0 ? (
            attendees.map((attendee, index) => {
              const isMe = attendee.user.id === user?.id;
              return (
                <Row
                  key={attendee.user.id}
                  title={isMe ? t('event.attendeeYou', { name: isolate(attendee.user.name) }) : attendee.user.name}
                  subtitle={attendee.isVisitor ? t('event.visitor') : undefined}
                  leading={<Avatar name={attendee.user.name} uri={attendee.user.avatarUrl} />}
                  trailing={isMe ? undefined : <Pill tone="neutral" label={t('event.message')} />}
                  onPress={isMe ? undefined : () => openDirectChat(attendee.user.id)}
                  last={index === attendees.length - 1}
                />
              );
            })
          ) : (
            <Card>
              <Text style={text.secondary}>{t('event.nobodyConfirmed')}</Text>
            </Card>
          )}
        </Section>
      )}

      {/* Inviting someone is planning, and planning is over once the group is out walking — by
          then the leader is marking a roll call, not signing people up. Also hidden when
          attendance isn't approved: on a trip day the roster is the manifest, not a list you
          top up, and the Web hides it on the same rule. */}
      {isLeader && activity.requiresRsvp && !running && activity.status !== 'completed' && (
        <VisitorInvite
          firstName={visitorFirstName}
          onFirstNameChange={setVisitorFirstName}
          lastName={visitorLastName}
          onLastNameChange={setVisitorLastName}
          phone={visitorPhone}
          onPhoneChange={setVisitorPhone}
          email={visitorEmail}
          onEmailChange={setVisitorEmail}
          onInvite={handleInviteVisitor}
          submitting={visitorSubmitting}
          message={visitorMessage}
        />
      )}

      <RouteList
        points={meetingPoints}
        currentPointId={activity.currentMeetingPointId}
        timeZone={activity.effectiveTimeZone}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  chat: { marginStart: 'auto', paddingVertical: space.sm },
  desc: { marginBottom: space.md },
  controls: { marginTop: space.sm },
  planned: { marginTop: space.sm },
  broadcast: { marginTop: space.md },
});
