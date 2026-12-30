import type { AttendanceStatus, RollCallEntry } from '@meetingpnt/shared';
import type { QueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import { attendanceApi } from '../api/attendanceApi';
import { ApiError } from '../api/client';

/**
 * Roll-call marks waiting to reach the server. Every mark goes through here, signal or not: it
 * shows at once, is kept on the phone, and is sent as soon as it can be. A bus full of people in a
 * valley can't be a roll call that fails one person at a time.
 */
/** null takes a mark back: the person is unmarked again. */
export type Mark = AttendanceStatus | null;
interface QueuedMark {
  status: Mark;
  /** See `attendanceEntrySchema`: if this person has left in the meantime, that stands. */
  unlessLeft: boolean;
}
type Queued = Record<string, QueuedMark>;
/** By meeting point, then by user. */
export type Marks = Record<string, Queued>;

interface PendingState {
  /** Whose marks these are. Someone else signing in on this phone must not send them. */
  ownerId: string | null;
  marks: Marks;
  /** The last try didn't get through. Without it, "no signal" would flash on every ordinary mark. */
  stuck: boolean;
}

export const usePendingMarks = create<PendingState>(() => ({ ownerId: null, marks: {}, stuck: false }));

const key = (ownerId: string) => `meetingpnt.marks.${ownerId}`;

// Writes go in order, so an older state can't land on top of a newer one.
let lastWrite: Promise<unknown> = Promise.resolve();
function setMarks(ownerId: string, marks: Marks) {
  usePendingMarks.setState({ ownerId, marks });
  const write = () =>
    Object.keys(marks).length > 0
      ? SecureStore.setItemAsync(key(ownerId), JSON.stringify(marks))
      : SecureStore.deleteItemAsync(key(ownerId));
  lastWrite = lastWrite.then(write, write).catch(() => undefined);
}

/** What is left once `sent` got through. A mark changed while it was being sent stays. */
export function withoutSent(marks: Marks, meetingPointId: string, sent: Queued): Marks {
  const { [meetingPointId]: here = {}, ...rest } = marks;
  const left = Object.fromEntries(
    Object.entries(here).filter(([userId, mark]) => sent[userId] !== mark),
  );
  return Object.keys(left).length > 0 ? { ...rest, [meetingPointId]: left } : rest;
}

export function withPending(entries: RollCallEntry[], pending: Queued | undefined): RollCallEntry[] {
  if (!pending) return entries;
  return entries.map((e) => (e.user.id in pending ? { ...e, attendance: pending[e.user.id]!.status } : e));
}

/** The server understood and said no, so asking again won't help. */
function refused(err: unknown): boolean {
  return err instanceof ApiError && [400, 403, 404].includes(err.status);
}

let loading: Promise<void> | null = null;
export function loadPendingMarks(ownerId: string): Promise<void> {
  if (usePendingMarks.getState().ownerId === ownerId) return Promise.resolve();
  loading ??= SecureStore.getItemAsync(key(ownerId))
    .then((raw) => {
      // A mark made while this was being read is newer than anything read.
      if (usePendingMarks.getState().ownerId === ownerId) return;
      usePendingMarks.setState({ ownerId, marks: raw ? (JSON.parse(raw) as Marks) : {}, stuck: false });
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

let sending: Promise<void> | null = null;

/** Sends whatever is waiting. Never throws; what couldn't be sent is still waiting afterwards. */
export function sendPendingMarks(queryClient: QueryClient): Promise<void> {
  sending ??= (async () => {
    const { ownerId, marks } = usePendingMarks.getState();
    if (!ownerId) return;
    for (const [meetingPointId, sent] of Object.entries(marks)) {
      try {
        await attendanceApi.mark(
          meetingPointId,
          Object.entries(sent).map(([userId, mark]) => ({ userId, ...mark })),
        );
      } catch (err) {
        if (!refused(err)) {
          usePendingMarks.setState({ stuck: true });
          return;
        }
      }
      usePendingMarks.setState({ stuck: false });
      const now = usePendingMarks.getState();
      if (now.ownerId !== ownerId) return;
      const queryKey = ['meeting-points', meetingPointId, 'roll-call'];
      // Into the roll call before leaving the queue, or the person would flicker to unmarked.
      queryClient.setQueryData<{ entries: RollCallEntry[] }>(queryKey, (data) =>
        data ? { entries: withPending(data.entries, sent) } : data,
      );
      setMarks(ownerId, withoutSent(now.marks, meetingPointId, sent));
      void queryClient.invalidateQueries({ queryKey });
    }
  })().finally(() => {
    sending = null;
  });
  return sending;
}

/** `shown` is what the leader saw this person as when they were marked. */
export async function markAttendance(
  queryClient: QueryClient,
  ownerId: string,
  meetingPointId: string,
  userId: string,
  status: Mark,
  shown: Mark,
): Promise<void> {
  await loadPendingMarks(ownerId);
  const { marks } = usePendingMarks.getState();
  // What is shown may itself be a mark still waiting here, which says nothing about them leaving.
  const unlessLeft = marks[meetingPointId]?.[userId]?.unlessLeft ?? shown !== 'absent';
  setMarks(ownerId, { ...marks, [meetingPointId]: { ...marks[meetingPointId], [userId]: { status, unlessLeft } } });
  // A send already under way left before this mark, so this one needs its own.
  if (sending) await sending;
  await sendPendingMarks(queryClient);
}
