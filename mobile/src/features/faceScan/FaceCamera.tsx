import { isolate } from '@meetingpnt/shared';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FaceScanView, type FaceScanViewProps, type FacesEvent, type ScannedFace } from '../../../modules/face-scan';
import { useTranslation } from '../../i18n';
import { color, fontSize, fontWeight, radius, space, toneSolid, type Tone } from '../../ui';
import type { Track } from './matching';

/** False on iPhone, in Expo Go, and on an install from before the camera part was added. */
export const faceScanAvailable = FaceScanView !== null;

interface Props {
  facing: FaceScanViewProps['facing'];
  frame: FacesEvent | null;
  tracks: Track[];
  /** Who this roll call is waiting for, by user id. */
  expected: Set<string>;
  onFaces: (event: FacesEvent) => void;
  onError: (reason: string) => void;
}

/** The camera, with a box and a name over each face. Fills whatever it is put in. */
export function FaceCamera({ facing, frame, tracks, expected, onFaces, onError }: Props) {
  const { t } = useTranslation();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  if (!FaceScanView) return null;

  /** The preview fills its box and crops the overflow, so the frame is scaled up and centred. */
  function place(face: ScannedFace, within: Pick<FacesEvent, 'frameWidth' | 'frameHeight'>) {
    const { width, height } = size!;
    const scale = Math.max(width / within.frameWidth, height / within.frameHeight);
    // The front camera is shown as a mirror, while its frames are not mirrored.
    const x = facing === 'front' ? within.frameWidth - face.x - face.width : face.x;
    return {
      left: x * scale + (width - within.frameWidth * scale) / 2,
      top: face.y * scale + (height - within.frameHeight * scale) / 2,
      width: face.width * scale,
      height: face.height * scale,
    };
  }

  /** The camera sees past the edges of the box. Nobody should be marked, or get in the way of
   * adding someone, from where the leader can't see them. */
  function inView(face: ScannedFace, event: FacesEvent) {
    const at = place(face, event);
    const x = at.left + at.width / 2;
    const y = at.top + at.height / 2;
    return x >= 0 && y >= 0 && x <= size!.width && y <= size!.height;
  }

  function describe({ confirmed, match }: Track): { tone: Tone; label: string } {
    if (confirmed) {
      return expected.has(confirmed.id)
        ? { tone: 'success', label: confirmed.name }
        : { tone: 'warning', label: t('faceScan.notExpected', { name: isolate(confirmed.name) }) };
    }
    if (match.verdict === 'far') return { tone: 'neutral', label: t('faceScan.tooFar') };
    if (match.person && match.verdict !== 'unknown') {
      return { tone: 'warning', label: t('faceScan.maybe', { name: isolate(match.person.name) }) };
    }
    return { tone: 'neutral', label: t('faceScan.unknown') };
  }

  return (
    <View style={styles.box} onLayout={(e) => setSize(e.nativeEvent.layout)}>
      <FaceScanView
        style={StyleSheet.absoluteFill}
        facing={facing}
        onFaces={({ nativeEvent }) => {
          if (size) onFaces({ ...nativeEvent, faces: nativeEvent.faces.filter((f) => inView(f, nativeEvent)) });
        }}
        onScanError={({ nativeEvent }) => onError(nativeEvent.message)}
      />
      <View style={[StyleSheet.absoluteFill, styles.overlay]} pointerEvents="none">
        {size &&
          frame &&
          tracks.map((track) => {
            const { tone, label } = describe(track);
            return (
              <View key={track.id} style={[styles.face, place(track.face, frame), { borderColor: toneSolid[tone].bg }]}>
                <Text
                  numberOfLines={1}
                  style={[styles.label, { backgroundColor: toneSolid[tone].bg, color: toneSolid[tone].fg }]}
                >
                  {label}
                </Text>
              </View>
            );
          })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flex: 1, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: color.text },
  // Positions here are measured on the picture, so Hebrew must not swap left and right.
  overlay: { direction: 'ltr' },
  face: { position: 'absolute', borderWidth: 3, borderRadius: radius.md },
  label: {
    position: 'absolute',
    top: '100%',
    marginTop: space.xs,
    alignSelf: 'center',
    minWidth: 120,
    textAlign: 'center',
    borderRadius: radius.sm,
    overflow: 'hidden',
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
    fontSize: fontSize.footnote,
    fontWeight: fontWeight.medium,
  },
});
