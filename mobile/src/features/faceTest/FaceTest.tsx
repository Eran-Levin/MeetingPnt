import { joinDot } from '@meetingpnt/shared';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Keyboard, StyleSheet, Text, View, type NativeSyntheticEvent } from 'react-native';
import type { FacesEvent } from '../../../modules/face-scan';
import { useTranslation } from '../../i18n';
import { Button, ButtonRow, Card, Empty, Section, TextField, space, text } from '../../ui';
import { FaceCamera } from './FaceCamera';
import { faceStore } from './faceStore';
import { MIN_FACE_WIDTH, averageSignature, updateTracks, type KnownFace, type Track } from './matching';

/** Frames averaged into one person's signature. */
const SAMPLES = 6;
const CAPTURE_TIMEOUT_MS = 10_000;

interface Seen {
  person: KnownFace;
  bestScore: number;
  /** From the face first appearing to its name being settled. */
  tookMs: number;
}

interface Capture {
  name: string;
  samples: number[][];
  startedAt: number;
}

export function FaceTest() {
  const { t } = useTranslation();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [facing, setFacing] = useState<'front' | 'back'>('back');
  const [known, setKnown] = useState<KnownFace[]>([]);
  const [frame, setFrame] = useState<FacesEvent | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [seen, setSeen] = useState<Seen[]>([]);
  const [name, setName] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Frames arrive several times a second, faster than state settles, so what they build on is here.
  const knownRef = useRef<KnownFace[]>([]);
  const tracksRef = useRef<Track[]>([]);
  const captureRef = useRef<Capture | null>(null);

  const replaceKnown = useCallback((people: KnownFace[]) => {
    knownRef.current = people;
    // Names already given were judged against the old list.
    tracksRef.current = [];
    setKnown(people);
  }, []);

  useEffect(() => {
    ImagePicker.requestCameraPermissionsAsync()
      .then((p) => setAllowed(p.granted))
      .catch(() => setAllowed(false));
    faceStore
      .list()
      .then(replaceKnown)
      .catch(() => setMessage(t('faceTest.storageFailed')));
  }, [replaceKnown, t]);

  async function finishCapture(capture: Capture) {
    captureRef.current = null;
    setProgress(null);
    try {
      const person = await faceStore.add(capture.name, averageSignature(capture.samples));
      replaceKnown([...knownRef.current, person]);
      setName('');
      setMessage(t('faceTest.added', { name: capture.name }));
    } catch {
      setMessage(t('faceTest.storageFailed'));
    }
  }

  function collect(event: FacesEvent, capture: Capture, now: number) {
    if (now - capture.startedAt > CAPTURE_TIMEOUT_MS) {
      captureRef.current = null;
      setProgress(null);
      setMessage(t('faceTest.captureFailed'));
      return;
    }
    // Two people in view, and there is no telling whose name this is.
    const [face, second] = event.faces;
    if (!face || second || face.width < MIN_FACE_WIDTH) return;
    capture.samples.push(face.signature);
    setProgress(capture.samples.length);
    if (capture.samples.length >= SAMPLES) void finishCapture(capture);
  }

  function handleFaces({ nativeEvent }: NativeSyntheticEvent<FacesEvent>) {
    const now = Date.now();
    if (captureRef.current) collect(nativeEvent, captureRef.current, now);

    const next = updateTracks(tracksRef.current, nativeEvent, knownRef.current, now);
    tracksRef.current = next;
    setFrame(nativeEvent);
    setTracks(next.filter((track) => track.lastSeen === now));

    const named = next.filter((track) => track.lastSeen === now && track.streak > 0 && track.confirmed);
    if (named.length === 0) return;
    setSeen((before) => {
      const result = [...before];
      for (const track of named) {
        const person = track.confirmed!;
        if (track.match.person?.id !== person.id) continue;
        const at = result.findIndex((s) => s.person.id === person.id);
        const existing = result[at];
        if (!existing) {
          result.unshift({ person, bestScore: track.match.score, tookMs: now - track.firstSeen });
        } else if (track.match.score > existing.bestScore) {
          result[at] = { ...existing, bestScore: track.match.score };
        }
      }
      return result;
    });
  }

  function handleAdd() {
    Keyboard.dismiss();
    setMessage(null);
    setProgress(0);
    captureRef.current = { name: name.trim(), samples: [], startedAt: Date.now() };
  }

  async function handleRemove(person: KnownFace) {
    try {
      await faceStore.remove(person.id);
      replaceKnown(knownRef.current.filter((p) => p.id !== person.id));
      setSeen((before) => before.filter((s) => s.person.id !== person.id));
    } catch {
      setMessage(t('faceTest.storageFailed'));
    }
  }

  function handleDeleteAll() {
    Alert.alert(t('faceTest.deleteAllTitle'), t('faceTest.deleteAllBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('faceTest.deleteAll'),
        style: 'destructive',
        onPress: async () => {
          try {
            await faceStore.clear();
            replaceKnown([]);
            setSeen([]);
          } catch {
            setMessage(t('faceTest.storageFailed'));
          }
        },
      },
    ]);
  }

  if (allowed === null) return null;
  if (!allowed) return <Text style={text.body}>{t('faceTest.needCamera')}</Text>;

  return (
    <>
      <FaceCamera
        facing={facing}
        frame={frame}
        tracks={tracks}
        onFaces={handleFaces}
        onScanError={({ nativeEvent }) => setMessage(t('faceTest.cameraFailed', { reason: nativeEvent.message }))}
      />
      <View style={styles.belowCamera}>
        <Text style={[text.secondary, styles.status]}>
          {message ?? (frame ? t('faceTest.speed', { ms: frame.elapsedMs }) : t('faceTest.starting'))}
        </Text>
        <Button
          label={t('faceTest.switchCamera')}
          variant="quiet"
          onPress={() => setFacing(facing === 'back' ? 'front' : 'back')}
        />
      </View>

      <Section label={t('faceTest.addSection')}>
        <Card>
          <Text style={[text.secondary, styles.blurb]}>{t('faceTest.addBlurb')}</Text>
          <TextField label={t('faceTest.name')} value={name} onChangeText={setName} editable={progress === null} />
          <Button
            label={progress === null ? t('faceTest.add') : t('faceTest.adding', { done: progress, total: SAMPLES })}
            onPress={handleAdd}
            busy={progress !== null}
            disabled={!name.trim()}
          />
        </Card>
      </Section>

      <Section label={t('faceTest.recognized')}>
        {seen.length === 0 && <Empty headline={t('faceTest.nobodyYet')} />}
        {seen.map(({ person, bestScore, tookMs }) => (
          <View key={person.id} style={styles.row}>
            <Text style={[text.bodyStrong, styles.rowName]}>{person.name}</Text>
            <Text style={text.secondary}>
              {joinDot([
                t('faceTest.score', { score: Math.round(bestScore * 100) }),
                t('faceTest.took', { seconds: (tookMs / 1000).toFixed(1) }),
              ])}
            </Text>
          </View>
        ))}
        {seen.length > 0 && (
          <Button label={t('faceTest.startOver')} variant="secondary" onPress={() => setSeen([])} />
        )}
      </Section>

      <Section label={t('faceTest.people')}>
        <Text style={[text.secondary, styles.blurb]}>{t('faceTest.privacy')}</Text>
        {known.map((person) => (
          <View key={person.id} style={styles.row}>
            <Text style={[text.body, styles.rowName]}>{person.name}</Text>
            <Button label={t('faceTest.remove')} variant="quiet" onPress={() => handleRemove(person)} />
          </View>
        ))}
        {known.length > 0 && (
          <ButtonRow>
            <Button label={t('faceTest.deleteAll')} variant="danger" onPress={handleDeleteAll} grow />
          </ButtonRow>
        )}
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  belowCamera: { flexDirection: 'row', alignItems: 'center', marginTop: space.sm, gap: space.sm },
  status: { flex: 1 },
  blurb: { marginBottom: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  rowName: { flex: 1 },
});
