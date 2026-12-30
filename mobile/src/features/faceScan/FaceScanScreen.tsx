import { isolate, joinDot } from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, Vibration, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { FacesEvent } from '../../../modules/face-scan';
import { activitiesApi } from '../../api/activitiesApi';
import { attendanceApi } from '../../api/attendanceApi';
import { groupsApi } from '../../api/groupsApi';
import { useTranslation } from '../../i18n';
import { markAttendance, usePendingMarks, withPending, type Mark } from '../../services/pendingMarks';
import { useAuthStore } from '../../store/authStore';
import { Button, Empty, ScreenHeader, color, space, text } from '../../ui';
import { FaceCamera } from './FaceCamera';
import { faceStore } from './faceStore';
import { SURE, matchSignature, updateTracks, type KnownFace, type Track } from './matching';
import { CAPTURE_FRAMES, useFaceCapture } from './useFaceCapture';

/**
 * Marked already, or taken back by the leader: either way, not again by the camera. By meeting
 * point and person, and outside the screen, so closing and reopening it doesn't undo an Undo.
 */
const settled = new Set<string>();

const REFRESH_MS = 15_000;

interface Props {
  groupId: string;
  activityId: string;
}

/**
 * Roll call by camera (MPNT-43): people walk up, the phone recognizes them and marks them here.
 *
 * It only ever marks someone present, never missing, and only someone nobody has marked yet: a
 * person who left, or whose mark the leader took back, is the leader's call. The list underneath
 * is for whoever the camera doesn't know, and for anyone who would rather not be scanned.
 */
export function FaceScanScreen({ groupId, activityId }: Props) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const [focused, setFocused] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [facing, setFacing] = useState<'front' | 'back'>('back');
  const [signatures, setSignatures] = useState<Record<string, number[]>>({});
  const [frame, setFrame] = useState<FacesEvent | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [lastMarked, setLastMarked] = useState<{ userId: string; name: string } | null>(null);

  const activityQuery = useQuery({
    queryKey: ['activities', activityId],
    queryFn: () => activitiesApi.get(activityId),
  });
  const pointId = activityQuery.data?.activity.currentMeetingPointId ?? null;
  const rollCallQuery = useQuery({
    queryKey: ['meeting-points', pointId, 'roll-call'],
    queryFn: () => attendanceApi.rollCall(pointId!),
    enabled: !!pointId,
    // Someone can leave from their own phone while the leader stands here scanning.
    refetchInterval: REFRESH_MS,
  });
  const membersQuery = useQuery({
    queryKey: ['groups', groupId, 'members'],
    queryFn: () => groupsApi.listMembers(groupId),
  });
  const pending = usePendingMarks((s) => (pointId ? s.marks[pointId] : undefined));
  const stuck = usePendingMarks((s) => s.stuck) && !!pending;
  const serverEntries = rollCallQuery.data?.entries;
  const entries = useMemo(() => withPending(serverEntries ?? [], pending), [serverEntries, pending]);
  const members = membersQuery.data?.members;

  /** Everyone whose face is known, expected here or not: someone who isn't should be named as
   * themselves rather than mistaken for whoever looks most like them. */
  const known = useMemo<KnownFace[]>(() => {
    const names = new Map<string, string>();
    for (const m of members ?? []) names.set(m.userId, m.user.name);
    for (const e of entries) names.set(e.user.id, e.user.name);
    return Object.entries(signatures).flatMap(([id, signature]) => {
      const name = names.get(id);
      return name ? [{ id, name, signature }] : [];
    });
  }, [members, entries, signatures]);
  const expected = useMemo(() => new Set(entries.map((e) => e.user.id)), [entries]);

  // Frames arrive several times a second, faster than state settles.
  const tracksRef = useRef<Track[]>([]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  useEffect(() => {
    ImagePicker.requestCameraPermissionsAsync()
      .then((p) => setAllowed(p.granted))
      .catch(() => setAllowed(false));
    faceStore
      .list(groupId)
      .then(setSignatures)
      .catch(() => setMessage(t('faceScan.storageFailed')));
  }, [groupId, t]);

  // The next stop is a new roll call.
  useEffect(() => setLastMarked(null), [pointId]);

  // Someone removed from the group takes their face with them.
  useEffect(() => {
    if (!members) return;
    faceStore
      .keepMembers(groupId, new Set(members.map((m) => m.userId)))
      .then(() => faceStore.list(groupId))
      .then(setSignatures)
      .catch(() => undefined);
  }, [groupId, members]);

  const capture = useFaceCapture(handleCaptured, (userId) =>
    setMessage(t('faceScan.captureFailed', { name: isolate(nameOf(userId)) })),
  );

  function nameOf(userId: string) {
    return entries.find((e) => e.user.id === userId)?.user.name ?? '';
  }

  function mark(userId: string, status: Mark) {
    if (!user || !pointId) return;
    settled.add(`${pointId}:${userId}`);
    const shown = entries.find((e) => e.user.id === userId)?.attendance ?? null;
    markAttendance(queryClient, user.id, pointId, userId, status, shown).catch(() =>
      setMessage(t('faceScan.storageFailed')),
    );
  }

  function markPresent(userId: string, name: string) {
    mark(userId, 'present');
    Vibration.vibrate(80);
    setMessage(null);
    setLastMarked({ userId, name });
  }

  function handleFaces(event: FacesEvent) {
    const now = Date.now();
    setFrame(event);
    if (capture.take(event, now)) {
      tracksRef.current = [];
      setTracks([]);
      return;
    }
    const next = updateTracks(tracksRef.current, event, known, now);
    tracksRef.current = next;
    const visible = next.filter((track) => track.lastSeen === now);
    setTracks(visible);

    for (const { confirmed } of visible) {
      if (!confirmed || settled.has(`${pointId}:${confirmed.id}`)) continue;
      const entry = entries.find((e) => e.user.id === confirmed.id);
      if (entry && entry.attendance === null) markPresent(confirmed.id, confirmed.name);
    }
  }

  async function save(userId: string, signature: number[]) {
    try {
      const isVisitor = entries.find((e) => e.user.id === userId)?.isVisitor ?? false;
      await faceStore.add(groupId, userId, isVisitor, signature);
      setSignatures((before) => ({ ...before, [userId]: signature }));
      // Standing in front of the camera to be added is being here.
      markPresent(userId, nameOf(userId));
    } catch {
      setMessage(t('faceScan.storageFailed'));
    }
  }

  function handleCaptured(userId: string, signature: number[]) {
    // Adding one person under another's name would mark the wrong one from then on.
    const { person, score } = matchSignature(signature, known.filter((k) => k.id !== userId));
    if (!person || score < SURE) {
      void save(userId, signature);
      return;
    }
    Alert.alert(
      t('faceScan.lookalikeTitle', { name: isolate(person.name) }),
      t('faceScan.lookalikeBody', { name: isolate(nameOf(userId)) }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('faceScan.addAnyway'), onPress: () => void save(userId, signature) },
      ],
    );
  }

  function handleAdd(userId: string, name: string) {
    Alert.alert(t('faceScan.consentTitle', { name: isolate(name) }), t('faceScan.consentBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('faceScan.consentYes'),
        onPress: () => {
          setMessage(null);
          setLastMarked(null);
          capture.start(userId);
        },
      },
    ]);
  }

  async function forget(userIds: string[]) {
    try {
      for (const userId of userIds) await faceStore.remove(groupId, userId);
      setSignatures(await faceStore.list(groupId));
      tracksRef.current = [];
    } catch {
      setMessage(t('faceScan.storageFailed'));
    }
  }

  function confirmForget(title: string, userIds: string[]) {
    Alert.alert(title, t('faceScan.deleteBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('faceScan.delete'), style: 'destructive', onPress: () => void forget(userIds) },
    ]);
  }

  const present = entries.filter((e) => e.attendance === 'present').length;
  const stored = Object.keys(signatures);

  function status() {
    if (capture.progress) {
      return t('faceScan.capturing', {
        name: isolate(nameOf(capture.progress.userId)),
        done: capture.progress.done,
        total: CAPTURE_FRAMES,
      });
    }
    if (message) return message;
    if (lastMarked) return t('faceScan.marked', { name: isolate(lastMarked.name) });
    if (stored.length === 0) return t('faceScan.addFirst');
    return frame ? t('faceScan.ready') : t('faceScan.starting');
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top + space.lg }]}>
      <View style={styles.padded}>
        <ScreenHeader
          title={t('faceScan.title')}
          subtitle={t('faceScan.tally', { present, total: entries.length })}
          account={false}
          back
        />
      </View>

      {allowed === false && <Text style={[text.body, styles.padded]}>{t('faceScan.needCamera')}</Text>}
      {allowed && (
        <View style={styles.padded}>
          <View style={styles.camera}>
            {focused && (
              <FaceCamera
                facing={facing}
                frame={frame}
                tracks={tracks}
                expected={expected}
                onFaces={handleFaces}
                onError={(reason) => setMessage(t('faceScan.cameraFailed', { reason }))}
              />
            )}
          </View>
          <View style={styles.status}>
            <Text style={[text.bodyStrong, styles.statusText]} accessibilityLiveRegion="polite">
              {status()}
            </Text>
            {capture.progress ? (
              <Button label={t('common.cancel')} variant="secondary" onPress={capture.stop} />
            ) : lastMarked ? (
              <Button
                label={t('faceScan.undo')}
                variant="secondary"
                onPress={() => {
                  mark(lastMarked.userId, null);
                  setLastMarked(null);
                }}
              />
            ) : (
              <Button
                label={t('faceScan.switchCamera')}
                variant="quiet"
                onPress={() => setFacing(facing === 'back' ? 'front' : 'back')}
              />
            )}
          </View>
        </View>
      )}

      <ScrollView contentContainerStyle={styles.list}>
        {stuck && <Text style={text.secondary}>{t('rollCall.waiting')}</Text>}
        {entries.length === 0 && !rollCallQuery.isPending && <Empty headline={t('rollCall.emptyHeadline')} />}
        {entries.map(({ user: person, attendance, isVisitor }) => {
          const here = attendance === 'present';
          return (
            <View key={person.id} style={styles.person}>
              <View style={styles.name}>
                <Text style={text.bodyStrong} numberOfLines={1}>
                  {person.name}
                </Text>
                {(isVisitor || attendance === 'absent') && (
                  <Text style={text.secondary}>
                    {joinDot([
                      isVisitor ? t('rollCall.visitor') : null,
                      attendance === 'absent' ? t('rollCall.left') : null,
                    ])}
                  </Text>
                )}
              </View>
              {person.id in signatures ? (
                <Button
                  label={t('faceScan.deleteFace')}
                  variant="quiet"
                  onPress={() =>
                    confirmForget(t('faceScan.deleteOneTitle', { name: isolate(person.name) }), [person.id])
                  }
                />
              ) : (
                <Button
                  label={t('faceScan.addFace')}
                  variant="quiet"
                  disabled={!allowed || capture.progress !== null}
                  onPress={() => handleAdd(person.id, person.name)}
                />
              )}
              <Button
                label={t('rollCall.here')}
                variant={here ? 'primary' : 'secondary'}
                // Tapping again takes a mistaken mark back.
                onPress={() => mark(person.id, here ? null : 'present')}
              />
            </View>
          );
        })}
        <Text style={[text.secondary, styles.privacy]}>{t('faceScan.privacy')}</Text>
        {stored.length > 0 && (
          <Button
            label={t('faceScan.deleteAll')}
            variant="secondary"
            onPress={() => confirmForget(t('faceScan.deleteAllTitle'), stored)}
          />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surfaceSunken },
  padded: { paddingHorizontal: space.lg },
  // Most of the width but not most of the height: the list has to stay in reach under it.
  camera: { width: '100%', aspectRatio: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginVertical: space.sm },
  statusText: { flex: 1 },
  list: { paddingHorizontal: space.lg, paddingBottom: space.xxl },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: color.border,
  },
  name: { flex: 1, minWidth: 0 },
  privacy: { marginVertical: space.lg },
});
