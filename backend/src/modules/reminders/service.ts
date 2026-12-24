import {
  dueReminder,
  effectiveStart,
  isolate,
  joinDot,
  navigationUrl,
  pushText,
  type ReminderKind,
} from '@meetingpnt/shared';
import { Prisma, type Activity } from '@prisma/client';
import { listFirstMeetingPoints } from '../../db/geo.js';
import { prisma } from '../../db/prisma.js';
import { sendPushNotifications } from '../../lib/expoPushClient.js';
import { toLocale, toNavApp } from '../../lib/userName.js';
import { loadStatusContext, statusOf, zoneOf } from '../activities/status.js';

/**
 * Reminders are found by looking, not queued ahead: each sweep asks which events are due one right
 * now. Editing, moving, copying or cancelling an event therefore needs no bookkeeping here.
 */

const SWEEP_EVERY_MS = 10 * 60_000;
const HOUR_MS = 3_600_000;

type FirstStop = Awaited<ReturnType<typeof listFirstMeetingPoints>>[number];

/**
 * Marks the reminder as sent for this start; false when it already was. Done before sending, so two
 * servers overlapping during a deploy can't both send. Raw SQL keeps `updated_at` still, which the
 * calendar feed reads as "the event changed".
 */
async function claim(activityId: string, kind: ReminderKind, startAt: Date): Promise<boolean> {
  const column = Prisma.raw(kind === 'tomorrow' ? 'tomorrow_reminder_for' : 'today_reminder_for');
  const claimed = await prisma.$executeRaw`
    UPDATE activities SET ${column} = ${startAt}
    WHERE id = ${activityId} AND status = 'published' AND ${column} IS DISTINCT FROM ${startAt}
  `;
  return claimed === 1;
}

/** Everyone expected: the leader, the roster and visitors, minus whoever declined. */
async function loadRecipients(activity: Activity) {
  return prisma.user.findMany({
    where: {
      pushTokens: { some: {} },
      rsvps: { none: { activityId: activity.id, status: 'declined' } },
      OR: [
        { groupsLed: { some: { id: activity.groupId } } },
        { groupMemberships: { some: { groupId: activity.groupId, status: 'active' } } },
        { activityGuestOf: { some: { activityId: activity.id } } },
      ],
    },
    include: { pushTokens: true },
  });
}

async function sendReminder(
  activity: Activity,
  reminder: { kind: ReminderKind; startAt: Date; expiresAt: Date; timeZone: string; hasClock: boolean },
  stop: FirstStop | undefined,
  now: Date,
) {
  const users = await loadRecipients(activity);
  await sendPushNotifications(
    users.flatMap((user) => {
      const locale = toLocale(user.locale);
      const time = reminder.startAt.toLocaleTimeString(locale, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: reminder.timeZone,
      });
      const title = !reminder.hasClock
        ? pushText(locale, 'reminderTomorrowAllDay')
        : pushText(locale, reminder.kind === 'tomorrow' ? 'reminderTomorrow' : 'reminderToday', {
            time: isolate(time),
          });
      return user.pushTokens.map((token) => ({
        to: token.expoPushToken,
        title,
        body: joinDot([activity.title, stop?.label]),
        // A phone that was off must not be told "tomorrow" once tomorrow has come.
        ttl: Math.max(0, Math.floor((reminder.expiresAt.getTime() - now.getTime()) / 1000)),
        priority: 'high' as const,
        // The category is what puts the Directions button on the notification.
        categoryId: stop ? 'event_reminder' : undefined,
        data: {
          type: 'activity_reminder',
          activityId: activity.id,
          groupId: activity.groupId,
          directionsUrl: stop
            ? navigationUrl(
                { googleMapsUrl: stop.googleMapsUrl, location: { lat: stop.lat, lng: stop.lng } },
                toNavApp(user.navApp),
              )
            : undefined,
        },
      }));
    }),
  );
}

/** Sends every reminder due at this moment. Returns how many events were reminded about. */
export async function sendDueReminders(now: Date = new Date()): Promise<number> {
  const candidates = await prisma.activity.findMany({
    where: {
      status: 'published',
      startedAt: null,
      endedAt: null,
      // A closed group is finished with, whatever was left on its schedule.
      group: { status: { not: 'completed' } },
      // Wide enough for the evening before the latest start of a day, and for an all-day event,
      // which begins at its first stop rather than at its stored start.
      startAt: { gt: new Date(now.getTime() - 25 * HOUR_MS), lt: new Date(now.getTime() + 31 * HOUR_MS) },
    },
  });
  if (candidates.length === 0) return 0;

  const ctx = await loadStatusContext(candidates);
  const stops = new Map(
    (await listFirstMeetingPoints(candidates.map((a) => a.id))).map((s) => [s.activityId, s]),
  );

  let sent = 0;
  for (const activity of candidates) {
    try {
      const timeZone = zoneOf(activity, ctx);
      // No zone set anywhere means there is no telling when its evening is, or what time to state.
      if (!timeZone || statusOf(activity, ctx, now) !== 'published') continue;

      const startAt = effectiveStart({
        ...activity,
        timeZone,
        firstStopAt: ctx.firstStops.get(activity.id)?.time ?? null,
      });
      const due = dueReminder({ startAt, timeZone, publishedAt: activity.publishedAt }, now);
      if (!due || !(await claim(activity.id, due.kind, startAt))) continue;

      const hasClock = !activity.allDay || startAt.getTime() !== activity.startAt.getTime();
      await sendReminder(activity, { ...due, startAt, timeZone, hasClock }, stops.get(activity.id), now);
      sent += 1;
    } catch (err) {
      // One event's trouble must not cost the others their reminder.
      console.error(`[reminders] activity ${activity.id} failed`, err);
    }
  }
  return sent;
}

/**
 * Sweeps at boot and then every few minutes. The boot sweep matters on the free tier: the server
 * sleeps when idle, so a scheduled request that merely wakes it is enough to send what is due.
 */
export function startReminderSweep() {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const sent = await sendDueReminders();
      if (sent > 0) console.log(`[reminders] sent for ${sent} event(s)`);
    } catch (err) {
      console.error('[reminders] sweep failed', err);
    } finally {
      running = false;
    }
  };
  void sweep();
  setInterval(() => void sweep(), SWEEP_EVERY_MS).unref();
}
