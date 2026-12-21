import { wallClock, zonedDateKey, zonedTimeToInstant } from './timeZone.js';

export type ReminderKind = 'tomorrow' | 'today';

export interface ReminderInput {
  /** When the event begins (see `effectiveStart`). */
  startAt: Date;
  /** The event's own clock, which every hour below is read on. */
  timeZone: string;
  /** Null for events published before this was recorded. */
  publishedAt: Date | null;
}

const EVENING_HOUR = 19;
/** A late sweep may still send the evening reminder, but not into the night. */
const EVENING_LAST_HOUR = 22;
const TODAY_LEAD_MS = 2 * 3_600_000;
/** Nobody is woken by a reminder; an event too early for one was covered the evening before. */
const TODAY_EARLIEST_HOUR = 8;
/** Closer to the start than this, people are already on their way. */
const TODAY_CUTOFF_MS = 30 * 60_000;

/**
 * Which reminder, if any, should go out now. "Tomorrow" goes at 19:00 the evening before, while
 * there is still time to set an alarm; "today" two hours before, never before 08:00. Each has a
 * window rather than a moment, because whatever asks may be running late. `expiresAt` is when the
 * wording stops being true, for a phone that was off.
 */
export function dueReminder(
  input: ReminderInput,
  now: Date,
): { kind: ReminderKind; expiresAt: Date } | null {
  const { startAt, timeZone, publishedAt } = input;
  const day = wallClock(startAt, timeZone);
  const at = (dayOffset: number, hour: number) =>
    zonedTimeToInstant(
      { year: day.year, month: day.month, day: day.day + dayOffset, hour },
      timeZone,
    );
  const isDue = (from: Date, until: Date) =>
    now >= from && now < until && !(publishedAt && publishedAt > from);

  if (isDue(at(-1, EVENING_HOUR), at(-1, EVENING_LAST_HOUR))) {
    return { kind: 'tomorrow', expiresAt: at(0, 0) };
  }

  const todayAt = new Date(startAt.getTime() - TODAY_LEAD_MS);
  const civil =
    zonedDateKey(todayAt, timeZone) === zonedDateKey(startAt, timeZone) &&
    wallClock(todayAt, timeZone).hour >= TODAY_EARLIEST_HOUR;
  if (civil && isDue(todayAt, new Date(startAt.getTime() - TODAY_CUTOFF_MS))) {
    return { kind: 'today', expiresAt: startAt };
  }
  return null;
}
