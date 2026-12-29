import { useState } from 'react';
import { StyleSheet, Text, View, type LayoutRectangle } from 'react-native';
import { FaceScanView, type FaceScanViewProps, type FacesEvent } from '../../../modules/face-scan';
import { useTranslation } from '../../i18n';
import { color, fontSize, fontWeight, radius, space, toneSolid, type Tone } from '../../ui';
import type { Track } from './matching';

interface Props extends Pick<FaceScanViewProps, 'facing' | 'onFaces' | 'onScanError'> {
  frame: FacesEvent | null;
  tracks: Track[];
}

/** The camera, with a box and a name over each face. */
export function FaceCamera({ facing, frame, tracks, onFaces, onScanError }: Props) {
  const { t } = useTranslation();
  const [size, setSize] = useState<LayoutRectangle | null>(null);
  if (!FaceScanView) return null;

  function describe(track: Track): { tone: Tone; label: string } {
    const { verdict, person, score } = track.match;
    if (track.confirmed) return { tone: 'success', label: track.confirmed.name };
    if (verdict === 'far') return { tone: 'neutral', label: t('faceTest.tooFar') };
    const points = Math.round(score * 100);
    if (person && verdict !== 'unknown') {
      return { tone: 'warning', label: t('faceTest.maybe', { name: person.name, score: points }) };
    }
    return { tone: 'neutral', label: t('faceTest.unknown', { score: points }) };
  }

  /** The preview fills its box and crops the overflow, so the frame is scaled up and centred. */
  function place({ face }: Track) {
    if (!frame || !size) return null;
    const scale = Math.max(size.width / frame.frameWidth, size.height / frame.frameHeight);
    const offsetX = (size.width - frame.frameWidth * scale) / 2;
    const offsetY = (size.height - frame.frameHeight * scale) / 2;
    // The front camera is shown as a mirror, while its frames are not mirrored.
    const x = facing === 'front' ? frame.frameWidth - face.x - face.width : face.x;
    return {
      left: x * scale + offsetX,
      top: face.y * scale + offsetY,
      width: face.width * scale,
      height: face.height * scale,
    };
  }

  return (
    <View style={styles.box} onLayout={(e) => setSize(e.nativeEvent.layout)}>
      <FaceScanView style={StyleSheet.absoluteFill} facing={facing} onFaces={onFaces} onScanError={onScanError} />
      <View style={[StyleSheet.absoluteFill, styles.overlay]} pointerEvents="none">
        {tracks.map((track) => {
          const { tone, label } = describe(track);
          return (
            <View key={track.id} style={[styles.face, place(track), { borderColor: toneSolid[tone].bg }]}>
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
  box: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: color.text,
  },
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
