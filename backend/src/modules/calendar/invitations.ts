import {
  buildIcsInvitation,
  emailText,
  isRtlLocale,
  isolate,
  type CalendarEvent,
  type Locale,
} from '@meetingpnt/shared';
import type { Activity } from '@prisma/client';
import { listFirstMeetingPoints } from '../../db/geo.js';
import { prisma } from '../../db/prisma.js';
import { bdi, isUndeliverable, senderAddress, sendCalendarEmail } from '../../lib/resendClient.js';
import { displayName, toLocale } from '../../lib/userName.js';

/**
 * Calendar invitations by email: publishing an event puts it on everyone's calendar, and a later
 * change or removal follows it there.
 *
 * Each person gets their own email carrying an invitation file (`buildIcsInvitation`). The sender
 * is MeetingPnt with the leader's name on it — sending as the leader's own address would need
 * access to their mail account. Nothing here may fail the action that triggered it: an event is
 * published whether or not an email went out, so everything is prepared, then sent in the
 * background, and errors are logged.
 */

/** `removed` takes an entry off one calendar as `cancelled` does, but the event itself goes ahead:
 * the person was taken off the group, and the email has to say that. */
export type CalendarChange = 'invited' | 'updated' | 'cancelled' | 'removed';

/** Resend's default limit is two requests a second. */
const SEND_GAP_MS = 600;

/** Every calendar email goes through one line, so two changes at once still keep to the limit, and
 * what was queued first arrives first. */
let queue: Promise<void> = Promise.resolve();

function enqueue(email: Parameters<typeof sendCalendarEmail>[0], logId: string) {
  queue = queue.then(async () => {
    try {
      await sendCalendarEmail(email);
    } catch (error) {
      console.error(`[calendar] invitation to one recipient failed (${logId})`, error);
    }
    await new Promise((resolve) => setTimeout(resolve, SEND_GAP_MS));
  });
}

/**
 * A calendar only accepts a change that is newer than what it holds, judged by this number. The
 * clock gives one that always grows without a counter to store: seconds since the start of 2026.
 */
function sequenceNow(): number {
  return Math.floor((Date.now() - Date.UTC(2026, 0, 1)) / 1000);
}

/** One repeating entry per series; an event published on its own goes under its own id. */
const seriesUid = (seriesId: string) => `series-${seriesId}`;
const multiDayUid = (id: string) => `multiday-${id}`;

interface Recipient {
  email: string;
  name: string;
  locale: Locale;
}

/**
 * Everyone whose calendar the event belongs on: the leader, the roster, and visitors to this one
 * event. Left out: placeholders — a roster slot for someone with no account has no real address —
 * and addresses that can't receive mail.
 *
 * `onlyTo` narrows it to particular people — someone added after the rest were invited.
 * `visitorsOnly` is for one day of a multi-day event, which the roster holds as part of the whole.
 */
async function recipientsOf(
  groupId: string,
  activityId?: string,
  options: { onlyTo?: string[]; visitorsOnly?: boolean } = {},
) {
  const [group, guests] = await Promise.all([
    prisma.group.findUniqueOrThrow({
      where: { id: groupId },
      include: {
        leader: true,
        members: { where: { status: 'active' }, include: { user: true } },
      },
    }),
    // Visitors belong to one event; a multi-day event has none of its own.
    activityId
      ? prisma.activityGuest.findMany({ where: { activityId }, include: { user: true } })
      : Promise.resolve([]),
  ]);

  const people = new Map<string, Recipient>();
  const roster = options.visitorsOnly ? [] : [group.leader, ...group.members.map((m) => m.user)];
  for (const user of [...roster, ...guests.map((g) => g.user)]) {
    if (user.isPlaceholder || isUndeliverable(user.email)) continue;
    if (options.onlyTo && !options.onlyTo.includes(user.id)) continue;
    people.set(user.id, {
      email: user.email,
      name: displayName(user),
      locale: toLocale(user.locale),
    });
  }
  return { group, recipients: [...people.values()] };
}

function buildEmail(
  change: CalendarChange,
  locale: Locale,
  names: { leader: string; group: string; title: string },
  options: { dates: number; askReply: boolean },
) {
  const subjectKey = {
    invited: 'eventInvitedSubject',
    updated: 'eventUpdatedSubject',
    cancelled: 'eventCancelledSubject',
    removed: 'eventRemovedSubject',
  } as const;
  const subject = emailText(locale, subjectKey[change], { title: isolate(names.title) });

  const params = {
    leader: bdi(names.leader),
    group: bdi(names.group),
    title: `<strong>${bdi(names.title)}</strong>`,
  };
  const intro =
    change === 'cancelled'
      ? emailText(locale, 'eventCancelledIntro', params)
      : change === 'removed'
        ? emailText(locale, 'eventRemovedIntro', params)
        : change === 'updated'
          ? emailText(locale, 'eventUpdatedIntro', params)
          : options.dates > 1
            ? emailText(locale, 'seriesInvitedIntro', { ...params, count: options.dates })
            : emailText(locale, 'eventInvitedIntro', params);

  const html = `
    <div lang="${locale}" dir="${isRtlLocale(locale) ? 'rtl' : 'ltr'}">
      <p>${intro}</p>
      ${options.askReply ? `<p>${emailText(locale, 'eventReplyInApp')}</p>` : ''}
    </div>
  `;
  return { subject, html };
}

/**
 * Works out every email for one change and returns the function that sends them. Split in two
 * because a removal has to read the event and its roster *before* the row is deleted, and send
 * only once it is.
 *
 * `seriesStarts` is given when a whole series is being published: `activity` is then its first
 * date and the rest ride along as repeats of the same entry.
 *
 * For a day of a multi-day event this reaches that day's visitors only.
 */
export async function prepareCalendarInvitations(
  change: CalendarChange,
  activity: Activity,
  seriesStarts?: Date[],
  onlyTo?: string[],
): Promise<{ count: number; send: () => void }> {
  const { group, recipients } = await recipientsOf(activity.groupId, activity.id, {
    onlyTo,
    visitorsOnly: Boolean(activity.multiDayEventId),
  });
  const [start] = await listFirstMeetingPoints([activity.id]);

  const inSeries = activity.seriesId && (seriesStarts || activity.invitedInstanceStart);
  const event: CalendarEvent = {
    uid: inSeries ? seriesUid(activity.seriesId!) : activity.id,
    title: activity.title,
    description: [group.name, activity.description, start?.googleMapsUrl]
      .filter(Boolean)
      .join('\n\n'),
    location: start?.label ?? null,
    startAt: activity.startAt,
    endAt: activity.endAt,
    allDay: activity.allDay,
  };

  const moreStarts = seriesStarts?.filter((s) => s.getTime() !== activity.startAt.getTime());
  return compose({
    change,
    event,
    group,
    recipients,
    dates: seriesStarts?.length ?? 1,
    askReply: activity.requiresRsvp,
    moreStarts,
    // A change to one date of a series names it by the start it was invited with.
    instanceStart: seriesStarts ? undefined : (activity.invitedInstanceStart ?? undefined),
    logId: activity.id,
  });
}

/**
 * The emails for one change, and the function that sends them. Shared by single events and
 * multi-day ones, which differ only in the entry they describe.
 */
function compose(args: {
  change: CalendarChange;
  event: CalendarEvent;
  group: Awaited<ReturnType<typeof recipientsOf>>['group'];
  recipients: Recipient[];
  dates: number;
  askReply: boolean;
  moreStarts?: Date[];
  instanceStart?: Date;
  logId: string;
}): { count: number; send: () => void } {
  const { change, event, group, recipients } = args;
  const leader = displayName(group.leader);
  const sequence = sequenceNow();
  const method =
    change === 'cancelled' || change === 'removed' ? ('cancel' as const) : ('request' as const);

  const emails = recipients.map((recipient) => ({
    to: recipient.email,
    ...buildEmail(
      change,
      recipient.locale,
      { leader, group: group.name, title: event.title },
      {
        dates: args.dates,
        // The leader isn't asked whether they're coming to their own event.
        askReply: change === 'invited' && args.askReply && recipient.email !== group.leader.email,
      },
    ),
    method,
    ics: buildIcsInvitation({
      method,
      event,
      sequence,
      organizer: { name: leader, email: senderAddress },
      attendee: { name: recipient.name, email: recipient.email },
      moreStarts: args.moreStarts,
      instanceStart: args.instanceStart,
    }),
  }));

  const send = () => {
    for (const email of emails) enqueue(email, args.logId);
  };
  return { count: emails.length, send };
}

/**
 * A multi-day event goes onto calendars as ONE entry spanning its days, with the days listed in
 * the description — not an email per day. The days themselves are left out of the per-event
 * invitations (see `multiDayEventId` in the activities service).
 */
export async function prepareMultiDayInvitations(
  change: CalendarChange,
  multiDayEventId: string,
  onlyTo?: string[],
): Promise<{ count: number; send: () => void }> {
  const multiDay = await prisma.multiDayEvent.findUniqueOrThrow({
    where: { id: multiDayEventId },
    include: { days: { orderBy: { startAt: 'asc' } } },
  });
  // Drafts are the leader's private planning space: a day not yet published stays off the entry.
  const days = multiDay.days.filter((day) => day.status !== 'draft');
  if (days.length === 0) return { count: 0, send: () => {} };

  const { group, recipients } = await recipientsOf(multiDay.groupId, undefined, { onlyTo });
  const agenda = days.map((day, index) => `${index + 1}. ${day.title}`).join('\n');
  const event: CalendarEvent = {
    uid: multiDayUid(multiDay.id),
    title: multiDay.title,
    description: [group.name, multiDay.description, agenda].filter(Boolean).join('\n\n'),
    startAt: days[0]!.startAt,
    endAt: days[days.length - 1]!.endAt,
    allDay: true,
  };
  return compose({
    change,
    event,
    group,
    recipients,
    dates: 1,
    askReply: days.some((day) => day.requiresRsvp),
    logId: multiDay.id,
  });
}

/** Several prepared sends as one. A part that can't be prepared is logged and left out. */
async function combine(
  parts: Promise<{ count: number; send: () => void }>[],
  logId: string,
): Promise<{ count: number; send: () => void }> {
  const ready = (await Promise.allSettled(parts)).flatMap((part) => {
    if (part.status === 'fulfilled') return [part.value];
    console.error(`[calendar] could not prepare invitations (${logId})`, part.reason);
    return [];
  });
  return {
    count: ready.reduce((sum, part) => sum + part.count, 0),
    send: () => ready.forEach((part) => part.send()),
  };
}

/** A change to days of a multi-day event, for the people visiting just those days. Their entry is
 * the day itself, so the whole-event invitation doesn't reach them. Never throws. */
export function prepareDayVisitorInvitations(change: CalendarChange, days: Activity[]) {
  return combine(
    days.map((day) => prepareCalendarInvitations(change, day)),
    days[0]?.multiDayEventId ?? '',
  );
}

/** One visitor's invitation to the event they were just added to, if it is still ahead. Never
 * throws: being added doesn't depend on it. */
export function prepareUpcomingForVisitor(activity: Activity, userId: string) {
  const ahead =
    activity.status === 'published' && !activity.endedAt && activity.endAt.getTime() > Date.now();
  return combine(
    ahead ? [prepareCalendarInvitations('invited', activity, undefined, [userId])] : [],
    activity.id,
  );
}

type SeriesDate = Activity & { invitedInstanceStart: Date };

/**
 * What a group has published and still ahead, as the calendar entries it makes up: events on their
 * own, multi-day events, and each series with its remaining dates in the order they were sent out.
 */
async function entriesAhead(groupId: string) {
  const ahead = await prisma.activity.findMany({
    where: { groupId, status: 'published', endedAt: null, endAt: { gt: new Date() } },
    orderBy: { startAt: 'asc' },
  });

  const singles: Activity[] = [];
  const multiDayIds = new Set<string>();
  const series = new Map<string, SeriesDate[]>();
  for (const activity of ahead) {
    const { seriesId, invitedInstanceStart } = activity;
    if (activity.multiDayEventId) {
      multiDayIds.add(activity.multiDayEventId);
    } else if (seriesId && invitedInstanceStart) {
      series.set(seriesId, [...(series.get(seriesId) ?? []), { ...activity, invitedInstanceStart }]);
    } else {
      singles.push(activity);
    }
  }
  for (const dates of series.values()) {
    dates.sort((a, b) => a.invitedInstanceStart.getTime() - b.invitedInstanceStart.getTime());
  }
  return { singles, multiDayIds: [...multiDayIds], series: [...series.values()] };
}

const lengthOf = (a: Activity) => a.endAt.getTime() - a.startAt.getTime();

/** A series' one repeating entry. It lists each date as it was first sent out, which is how later
 * changes name it. */
function prepareSeriesEntry(change: CalendarChange, dates: SeriesDate[], onlyTo: string[]) {
  const first = dates[0]!;
  const asInvited = {
    ...first,
    startAt: first.invitedInstanceStart,
    endAt: new Date(first.invitedInstanceStart.getTime() + lengthOf(first)),
  };
  return prepareCalendarInvitations(
    change,
    asInvited,
    dates.map((d) => d.invitedInstanceStart),
    onlyTo,
  );
}

/**
 * Everything already published and still ahead in a group, for one person who has just joined it —
 * the same entries the others hold, so later changes reach this one too: an event on its own, a
 * series as one repeating entry (plus any date since moved or rewritten), a multi-day event as one.
 * Never throws.
 */
export async function prepareUpcomingForMember(
  groupId: string,
  userId: string,
): Promise<{ count: number; send: () => void }> {
  const to = [userId];
  let parts: Promise<{ count: number; send: () => void }>[];
  try {
    const { singles, multiDayIds, series } = await entriesAhead(groupId);
    parts = [
      ...singles.map((a) => prepareCalendarInvitations('invited', a, undefined, to)),
      ...multiDayIds.map((id) => prepareMultiDayInvitations('invited', id, to)),
    ];
    for (const dates of series) {
      const first = dates[0]!;
      parts.push(prepareSeriesEntry('invited', dates, to));
      for (const date of dates) {
        const differs =
          date.startAt.getTime() !== date.invitedInstanceStart.getTime() ||
          lengthOf(date) !== lengthOf(first) ||
          date.title !== first.title ||
          date.description !== first.description;
        if (differs) parts.push(prepareCalendarInvitations('invited', date, undefined, to));
      }
    }
  } catch (error) {
    console.error(`[calendar] could not list events for a new member (${groupId})`, error);
    return { count: 0, send: () => {} };
  }

  return combine(parts, groupId);
}

/**
 * The other way round: takes those entries off the calendar of someone being removed from the group,
 * who would otherwise keep them for good — later changes go to the roster only. What they are still
 * visiting stays. Call it BEFORE the removal, since only someone on the roster is found as a
 * recipient, and send after. Never throws.
 */
export async function prepareRemovalForMember(
  groupId: string,
  userId: string,
): Promise<{ count: number; send: () => void }> {
  const to = [userId];
  let parts: Promise<{ count: number; send: () => void }>[];
  try {
    const [{ singles, multiDayIds, series }, visits] = await Promise.all([
      entriesAhead(groupId),
      prisma.activityGuest.findMany({
        where: { userId, activity: { groupId } },
        select: { activityId: true },
      }),
    ]);
    const visiting = new Set(visits.map((v) => v.activityId));
    // A visitor to one day of a multi-day event holds that day as an entry of its own, so the
    // whole-event entry goes either way.
    parts = [
      ...singles
        .filter((a) => !visiting.has(a.id))
        .map((a) => prepareCalendarInvitations('removed', a, undefined, to)),
      ...multiDayIds.map((id) => prepareMultiDayInvitations('removed', id, to)),
    ];
    for (const dates of series) {
      const others = dates.filter((d) => !visiting.has(d.id));
      // A visited date lives inside the series' entry, so then the others come off one by one.
      if (others.length === dates.length) {
        parts.push(prepareSeriesEntry('removed', dates, to));
      } else {
        parts.push(...others.map((d) => prepareCalendarInvitations('removed', d, undefined, to)));
      }
    }
  } catch (error) {
    console.error(`[calendar] could not list events for a removed member (${groupId})`, error);
    return { count: 0, send: () => {} };
  }

  return combine(parts, groupId);
}

/** Prepare and send a multi-day event's invitation, never throwing. */
export async function announceMultiDayChange(
  change: CalendarChange,
  multiDayEventId: string,
): Promise<number> {
  try {
    const { count, send } = await prepareMultiDayInvitations(change, multiDayEventId);
    send();
    return count;
  } catch (error) {
    console.error(`[calendar] could not prepare multi-day invitations (${multiDayEventId})`, error);
    return 0;
  }
}

/** Prepare and send, never throwing — for the callers that have nothing to do in between.
 * Returns how many people an invitation is going to, so the leader can be told. */
export async function announceCalendarChange(
  change: CalendarChange,
  activity: Activity,
  seriesStarts?: Date[],
): Promise<number> {
  try {
    const { count, send } = await prepareCalendarInvitations(change, activity, seriesStarts);
    send();
    return count;
  } catch (error) {
    console.error(`[calendar] could not prepare invitations (${activity.id})`, error);
    return 0;
  }
}
