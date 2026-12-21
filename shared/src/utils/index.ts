import { NavApp } from '../enums/index.js';
import { zonedDateKey } from './timeZone.js';

export * from './calendar.js';
export * from './timeZone.js';
export * from './activityStatus.js';
export * from './eventReminders.js';

export function isBeforeStartTime(startAt: string, now: Date = new Date()): boolean {
  return now.getTime() < new Date(startAt).getTime();
}

/**
 * Whether the leader is sharing a live position right now.
 *
 * `leaderBroadcastUntil` is a lease, so a non-null value is not the same as "broadcasting" — it
 * expires on its own and nothing rewrites it at that moment. Both clients and the server decide
 * through this one function so they can't disagree about when a broadcast has lapsed.
 */
export function isLeaderBroadcasting(
  leaderBroadcastUntil: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!leaderBroadcastUntil) return false;
  return new Date(leaderBroadcastUntil).getTime() > now.getTime();
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Renders an activity's span the way a leader would say it out loud, in the viewer's locale:
 *
 *   timed, one day   -> "16 Jun, 6:00 PM – 9:00 PM"
 *   timed, overnight -> "16 Jun, 11:00 PM – 17 Jun, 2:00 AM"
 *   all-day, one day -> "18 Jul"
 *   all-day, range   -> "18 Jul – 25 Jul"
 *
 * Shared so the portal and mobile never drift apart on this.
 *
 * `timeZone` is the event's effective zone: a photo tour in Denver reads "08:00" to everyone, not
 * the viewer's own conversion. Without one (nobody has set a zone yet) it reads in the viewer's zone.
 */
export function formatActivityWhen(
  startAt: string,
  endAt: string,
  allDay: boolean,
  locale?: string,
  timeZone?: string | null,
): string {
  const start = new Date(startAt);
  const end = new Date(endAt);
  const zone = timeZone || undefined;
  const dateOpts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: zone };
  const timeOpts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', timeZone: zone };
  const sameDay = zone
    ? zonedDateKey(start, zone) === zonedDateKey(end, zone)
    : isSameCalendarDay(start, end);

  const startDate = start.toLocaleDateString(locale, dateOpts);
  const endDate = end.toLocaleDateString(locale, dateOpts);

  if (allDay) {
    // A single whole day is stored as local midnight to 23:59:59. Read on a different clock than it
    // was made on, those two instants can land on neighbouring dates, so anything under a day and a
    // half is one day, named by its midpoint (noon on the day it was made for).
    if (end.getTime() - start.getTime() < 36 * 3_600_000) {
      const middle = new Date((start.getTime() + end.getTime()) / 2);
      return middle.toLocaleDateString(locale, dateOpts);
    }
    return sameDay ? startDate : `${startDate} – ${endDate}`;
  }

  const startTime = start.toLocaleTimeString(locale, timeOpts);
  const endTime = end.toLocaleTimeString(locale, timeOpts);

  return sameDay
    ? `${startDate}, ${startTime} – ${endTime}`
    : `${startDate}, ${startTime} – ${endDate}, ${endTime}`;
}

const FSI = '⁨'; // first-strong isolate
const PDI = '⁩'; // pop directional isolate
const LRI = '\u2066'; // left-to-right isolate

/** Any Hebrew or Arabic letter. */
const RTL_LETTER = /[\u0590-\u08FF]/;

/**
 * Wraps text someone typed — a group, event or place name, a phone number — so it keeps its own
 * direction inside a sentence built by us. Without it, an English place name in a Hebrew line drags
 * the "·" separators and any numbers beside it to the wrong side. Names are stored and shown
 * verbatim; this only fences them off. In JSX on the web, `<bdi>` does the same job.
 *
 * Text with a Hebrew or Arabic letter lets its first strong letter decide. Text with none — a phone
 * number, an email, plain digits — is forced left-to-right: with no letter to go by it would
 * otherwise take the line's direction, and in Hebrew "+972 53-593-8593" is drawn as
 * "972 53-593-8593+", with the plus stranded at the end.
 */
export function isolate(text: string): string {
  if (!text) return text;
  return `${RTL_LETTER.test(text) ? FSI : LRI}${text}${PDI}`;
}

/** Joins display fragments with a middle dot, isolating each so mixed-language parts can't
 * reorder the separators. Empty parts are dropped. */
export function joinDot(parts: Array<string | null | undefined | false>): string {
  return parts.filter((p): p is string => Boolean(p)).map(isolate).join('  ·  ');
}

/**
 * The weekday on a calendar block: "THU" in English, "ה׳" in Hebrew. Hebrew's short form is two
 * words ("יום ה׳"), which doesn't fit a block that is meant to be glanced at, so it uses the
 * narrow one.
 */
export function formatWeekdayShort(date: Date, locale?: string): string {
  const width = locale?.startsWith('he') ? 'narrow' : 'short';
  return date.toLocaleDateString(locale, { weekday: width }).toUpperCase();
}

/**
 * Where "Directions" sends someone. Google Maps uses the link the leader saved with the stop;
 * Waze is built from the stored coordinates, so it works however the leader created the point.
 * `navigate=yes` starts routing at once, and the link opens the Waze app when it's installed
 * and its web page when it isn't.
 */
export function navigationUrl(
  point: { googleMapsUrl: string; location: { lat: number; lng: number } },
  app: NavApp,
): string {
  if (app === NavApp.Waze) {
    return `https://waze.com/ul?ll=${point.location.lat},${point.location.lng}&navigate=yes`;
  }
  return point.googleMapsUrl;
}

/**
 * The two ways a calendar app takes a subscription, from one feed address.
 *
 * `webcal` is the scheme Apple Calendar and Outlook claim: opening it offers to subscribe. Google
 * Calendar claims nothing, so it gets its own "add by URL" page with the feed passed in — and it
 * wants the `webcal` form there too.
 */
export function calendarSubscribeLinks(feedUrl: string): { webcal: string; google: string } {
  const webcal = feedUrl.replace(/^https?:\/\//, 'webcal://');
  return {
    webcal,
    google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`,
  };
}

/**
 * The next whole hour — what a new event's start defaults to. A time control left to itself opens
 * at the current time of day, so the minutes would be whatever minute the leader happened to open
 * the form in (14:37); events start on the hour, and nobody has to scroll the minutes back to 0.
 */
export function nextFullHour(from: Date = new Date()): Date {
  const next = new Date(from);
  next.setHours(next.getHours() + 1, 0, 0, 0);
  return next;
}
