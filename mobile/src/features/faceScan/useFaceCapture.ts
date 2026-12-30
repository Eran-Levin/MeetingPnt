import { useRef, useState } from 'react';
import type { FacesEvent } from '../../../modules/face-scan';
import { MAYBE, MIN_FACE_WIDTH, averageSignature, similarity } from './matching';

/** Frames averaged into one person's signature. */
export const CAPTURE_FRAMES = 6;
const TIMEOUT_MS = 15_000;

interface Capture {
  userId: string;
  samples: number[][];
  startedAt: number;
}

/** Collects a few clear frames of one person, then hands over their signature. */
export function useFaceCapture(
  onCaptured: (userId: string, signature: number[]) => void,
  onFailed: (userId: string) => void,
) {
  // Frames arrive faster than state settles, so the capture itself lives here.
  const capture = useRef<Capture | null>(null);
  const [progress, setProgress] = useState<{ userId: string; done: number } | null>(null);

  function start(userId: string) {
    capture.current = { userId, samples: [], startedAt: Date.now() };
    setProgress({ userId, done: 0 });
  }

  function stop() {
    capture.current = null;
    setProgress(null);
  }

  /** True while a capture is using the camera. */
  function take(event: FacesEvent, now: number): boolean {
    const current = capture.current;
    if (!current) return false;
    if (now - current.startedAt > TIMEOUT_MS) {
      stop();
      onFailed(current.userId);
      return true;
    }
    const [face, second] = event.faces;
    // Two people in view, and there is no telling whose face this is.
    if (!face || second || face.width < MIN_FACE_WIDTH) return true;
    // Someone else stepped in halfway: start over with whoever is there now.
    const first = current.samples[0];
    if (first && similarity(first, face.signature) < MAYBE) current.samples = [];
    current.samples.push(face.signature);
    if (current.samples.length < CAPTURE_FRAMES) {
      setProgress({ userId: current.userId, done: current.samples.length });
    } else {
      stop();
      onCaptured(current.userId, averageSignature(current.samples));
    }
    return true;
  }

  return { progress, start, stop, take };
}
