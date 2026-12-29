import type { FacesEvent, ScannedFace } from '../../../modules/face-scan';

export interface KnownFace {
  id: string;
  name: string;
  signature: number[];
}

/**
 * How alike two signatures must be, from -1 to 1. 0.363 is where the model's authors put "same
 * person" when comparing two photos; naming someone out of a whole group needs more than that.
 * These are starting points, and finding the right ones is what the test screen is for.
 */
export const SURE = 0.5;
export const MAYBE = 0.363;
/** How far ahead of the second-best person the best one has to be. */
const MARGIN = 0.08;
/** Frames in a row that must agree before a name counts. */
const AGREEING_FRAMES = 3;
/** Narrower than this, in pixels, there isn't enough of a face to judge. */
export const MIN_FACE_WIDTH = 60;
/** A face not seen for this long has gone; the next one in its place starts from nothing. */
const FORGET_AFTER_MS = 700;

export type Verdict = 'sure' | 'maybe' | 'unknown' | 'far';

export interface Match {
  verdict: Verdict;
  /** The closest person, even when it isn't close enough: near misses are what we are measuring. */
  person: KnownFace | null;
  score: number;
}

export interface Track {
  id: number;
  face: ScannedFace;
  match: Match;
  /** Consecutive frames that were sure of the same person. */
  streak: number;
  /** Who this is, once enough frames agree. */
  confirmed: KnownFace | null;
  firstSeen: number;
  lastSeen: number;
}

function similarity(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += a[i]! * (b[i] ?? 0);
  return sum;
}

export function matchFace(face: ScannedFace, known: KnownFace[]): Match {
  const ranked = known
    .map((person) => ({ person, score: similarity(face.signature, person.signature) }))
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best) return { verdict: face.width < MIN_FACE_WIDTH ? 'far' : 'unknown', person: null, score: 0 };

  const clear = best.score - (ranked[1]?.score ?? -1) >= MARGIN;
  let verdict: Verdict = 'unknown';
  if (face.width < MIN_FACE_WIDTH) verdict = 'far';
  else if (best.score >= SURE && clear) verdict = 'sure';
  else if (best.score >= MAYBE) verdict = 'maybe';
  return { verdict, person: best.person, score: best.score };
}

/** How much two faces overlap, 0 to 1. */
function overlap(a: ScannedFace, b: ScannedFace): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.width * a.height + b.width * b.height - w * h);
}

let nextTrackId = 1;

/** Follows each face from the last frame into this one, so agreement is counted per person. */
export function updateTracks(
  tracks: Track[],
  frame: Pick<FacesEvent, 'faces'>,
  known: KnownFace[],
  now: number,
): Track[] {
  const alive = tracks.filter((t) => now - t.lastSeen <= FORGET_AFTER_MS);
  const pairs = frame.faces
    .flatMap((face) => alive.map((track) => ({ face, track, shared: overlap(face, track.face) })))
    .filter((p) => p.shared >= 0.3)
    .sort((a, b) => b.shared - a.shared);
  const followed = new Map<ScannedFace, Track>();
  const taken = new Set<Track>();
  for (const { face, track } of pairs) {
    if (followed.has(face) || taken.has(track)) continue;
    followed.set(face, track);
    taken.add(track);
  }

  const seen = frame.faces.map((face): Track => {
    const before = followed.get(face);
    const match = matchFace(face, known);
    const sure = match.verdict === 'sure';
    const same = before?.match.verdict === 'sure' && before.match.person?.id === match.person?.id;
    const streak = sure ? (same ? before!.streak + 1 : 1) : 0;
    // A name, once given, survives a blurred frame, but not frames that agree on someone else.
    const confirmed = streak >= AGREEING_FRAMES ? match.person : (before?.confirmed ?? null);
    return {
      id: before?.id ?? nextTrackId++,
      face,
      match,
      streak,
      confirmed,
      firstSeen: before?.firstSeen ?? now,
      lastSeen: now,
    };
  });
  return [...seen, ...alive.filter((t) => !taken.has(t))];
}

/** One signature out of several of the same person, which holds up better than any single frame. */
export function averageSignature(samples: number[][]): number[] {
  const sum = samples[0]!.map((_, i) => samples.reduce((total, s) => total + s[i]!, 0));
  const length = Math.sqrt(sum.reduce((total, v) => total + v * v, 0)) || 1;
  return sum.map((v) => v / length);
}
