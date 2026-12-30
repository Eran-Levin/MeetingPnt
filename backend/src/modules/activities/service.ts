import { randomUUID } from 'node:crypto';
import type {
  ActivityWithGroup,
  Activity as SharedActivity,
  CreateActivityDto,
  CopyMultiDayEventDto,
  CreateMultiDayEventDto,
  MoveMultiDayEventDto,
  MultiDayEvent as SharedMultiDayEvent,
  UpdateActivityDto,
  UpdateMultiDayEventDto,
} from '@meetingpnt/shared';
import { isolate, pushText, resolveTimeZone } from '@meetingpnt/shared';
import { Prisma, type Activity, type MultiDayEvent } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { shiftDays } from '../../lib/shiftDays.js';
import {
  copyMeetingPoints,
  insertMeetingPoint,
  shiftMeetingPointTimes,
} from '../../db/geo.js';
import { sendPushNotifications } from '../../lib/expoPushClient.js';
import { parseGoogleMapsUrl } from '../../lib/googleMapsUrlParser.js';
import { toLocale } from '../../lib/userName.js';
import { generateOccurrenceDates } from '../../lib/recurrence.js';
import {
  announceCalendarChange,
  announceMultiDayChange,
  prepareDayVisitorInvitations,
  prepareCalendarInvitations,
  prepareMultiDayInvitations,
} from '../calendar/invitations.js';
import { assertMembership } from '../groups/service.js';
import {
  currentStopIdOf,
  loadInheritedZones,
  loadStatusContext,
  statusOf,
  withEffectiveStatus,
  zoneOf,
  type InheritedZones,
  type StatusContext,
} from './status.js';

async function toSharedActivities(activities: Activity[]): Promise<SharedActivity[]> {
  const ctx = await loadStatusContext(activities);
  return activities.map((a) => buildSharedActivity(a, ctx));
}

async function toSharedActivity(activity: Activity): Promise<SharedActivity> {
  return (await toSharedActivities([activity]))[0]!;
}

function buildSharedActivity(activity: Activity, ctx: StatusContext): SharedActivity {
  const status = statusOf(activity, ctx);
  return {
    id: activity.id,
    groupId: activity.groupId,
    seriesId: activity.seriesId,
    multiDayEventId: activity.multiDayEventId,
    title: activity.title,
    description: activity.description,
    startAt: activity.startAt.toISOString(),
    endAt: activity.endAt.toISOString(),
    allDay: activity.allDay,
    timeZone: activity.timeZone,
    effectiveTimeZone: zoneOf(activity, ctx),
    transportMode: activity.transportMode,
    requiresRsvp: activity.requiresRsvp,
    singleLocation: activity.singleLocation,
    status,
    startedAt: activity.startedAt?.toISOString() ?? null,
    endedAt: activity.endedAt?.toISOString() ?? null,
    currentMeetingPointId: currentStopIdOf(activity, ctx, status),
    leaderBroadcastUntil: activity.leaderBroadcastUntil?.toISOString() ?? null,
    createdBy: activity.createdBy,
    createdAt: activity.createdAt.toISOString(),
    updatedAt: activity.updatedAt.toISOString(),
  };
}

async function assertGroupLeader(groupId: string, requesterId: string) {
  const group = await prisma.group.findUnique({ where: { id: groupId } });
  if (!group) {
    throw new HttpError(404, 'group_not_found');
  }
  if (group.leaderId !== requesterId) {
    throw new HttpError(403, 'leader_only_manage_activities');
  }
  return group;
}

async function getActivityOrThrow(activityId: string) {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) {
    throw new HttpError(404, 'activity_not_found');
  }
  return activity;
}

/** Leader, active group member, or an activity guest ("visitor") invited to this specific activity. */
export async function assertActivityParticipant(activityId: string, userId: string) {
  const activity = await getActivityOrThrow(activityId);

  const group = await prisma.group.findUnique({ where: { id: activity.groupId } });
  if (group?.leaderId === userId) {
    return activity;
  }

  const isMember = await prisma.groupMember.findFirst({
    where: { groupId: activity.groupId, userId, status: 'active' },
  });
  if (isMember) {
    return activity;
  }

  const isGuest = await prisma.activityGuest.findFirst({ where: { activityId, userId } });
  if (isGuest) {
    return activity;
  }

  throw new HttpError(403, 'not_activity_participant');
}

export async function createActivity(groupId: string, requesterId: string, dto: CreateActivityDto) {
  await assertGroupLeader(groupId, requesterId);

  // An all-day event has no start time to lend its first stop, and midnight would be a wrong guess.
  if (dto.allDay && dto.meetingPoints?.length && dto.meetingPoints[0]!.offsetMinutes == null) {
    throw new HttpError(400, 'first_stop_needs_time');
  }

  const firstStartAt = new Date(dto.startAt);
  const occurrenceDates = dto.recurrence
    ? generateOccurrenceDates(firstStartAt, dto.recurrence)
    : [firstStartAt];
  const seriesId = dto.recurrence ? randomUUID() : null;

  // Each occurrence keeps the same duration as the first — carrying the literal endAt across
  // would give every session in a series the first session's end.
  const durationMs = new Date(dto.endAt).getTime() - firstStartAt.getTime();

  const activities = await prisma.$transaction(
    occurrenceDates.map((startAt) =>
      prisma.activity.create({
        data: {
          groupId,
          seriesId,
          title: dto.title,
          description: dto.description,
          startAt,
          endAt: new Date(startAt.getTime() + durationMs),
          allDay: dto.allDay,
          timeZone: dto.timeZone ?? null,
          transportMode: dto.transportMode,
          requiresRsvp: dto.requiresRsvp,
          singleLocation: dto.singleLocation,
          createdBy: requesterId,
          status: 'draft',
        },
      }),
    ),
  );

  if (dto.meetingPoints && dto.meetingPoints.length > 0) {
    // Resolve each template's URL once — the coordinates are the same for every occurrence.
    const resolvedTemplates = await Promise.all(
      dto.meetingPoints.map(async (template) => {
        const location = await parseGoogleMapsUrl(template.googleMapsUrl);
        if (!location) {
          throw new HttpError(400, 'maps_coordinates_for_link', { url: template.googleMapsUrl });
        }
        return { ...template, location };
      }),
    );

    for (const activity of activities) {
      for (const [index, template] of resolvedTemplates.entries()) {
        // The first stop is where everyone gathers, so without a time of its own it is the start.
        const offset = template.offsetMinutes ?? (index === 0 ? 0 : null);
        await insertMeetingPoint({
          groupId,
          activityId: activity.id,
          label: template.label,
          googleMapsUrl: template.googleMapsUrl,
          location: template.location,
          time: offset === null ? null : new Date(activity.startAt.getTime() + offset * 60_000),
          createdBy: requesterId,
        });
      }
    }
  }

  return toSharedActivities(activities);
}

/** Publishes every still-draft occurrence in a recurring series at once, sending a single
 * summary push per member rather than one per occurrence. */
export async function publishSeries(seriesId: string, requesterId: string) {
  const occurrences = await prisma.activity.findMany({ where: { seriesId } });
  if (occurrences.length === 0) {
    throw new HttpError(404, 'series_not_found');
  }
  const group = await assertGroupLeader(occurrences[0]!.groupId, requesterId);

  const draftIds = occurrences.filter((a) => a.status === 'draft').map((a) => a.id);
  if (draftIds.length === 0) {
    throw new HttpError(409, 'series_all_published');
  }

  const members = await prisma.groupMember.findMany({
    where: { groupId: occurrences[0]!.groupId, status: 'active' },
    include: { user: { include: { pushTokens: true } } },
  });

  const requiresRsvpByActivity = new Map(occurrences.map((o) => [o.id, o.requiresRsvp]));

  const updated = await prisma.$transaction(async (tx) => {
    await tx.activity.updateMany({
      where: { id: { in: draftIds } },
      data: { status: 'published', publishedAt: new Date() },
    });
    // The start each date goes out with — what a later change to just that date refers back to.
    await tx.$executeRaw`
      UPDATE activities SET invited_instance_start = start_at WHERE id IN (${Prisma.join(draftIds)})
    `;
    await tx.rsvp.createMany({
      data: draftIds.flatMap((activityId) =>
        members.map((member) => ({
          activityId,
          userId: member.userId,
          status: requiresRsvpByActivity.get(activityId) ? ('pending' as const) : ('approved' as const),
        })),
      ),
      skipDuplicates: true,
    });
    return tx.activity.findMany({ where: { seriesId }, orderBy: { startAt: 'asc' } });
  });

  // Each member is told in their own language.
  await sendPushNotifications(
    members
      .filter((m) => m.userId !== requesterId)
      .flatMap((m) => {
        const locale = toLocale(m.user.locale);
        return m.user.pushTokens.map((token) => ({
          to: token.expoPushToken,
          title: pushText(locale, 'seriesPublishedTitle', { group: isolate(group.name) }),
          body: pushText(locale, 'seriesPublishedBody', {
            title: isolate(occurrences[0]!.title),
            count: draftIds.length,
          }),
          data: { type: 'activity_series_published', seriesId },
        }));
      }),
  );

  // One repeating calendar entry for the lot, not an email per date.
  const newlyPublished = updated.filter((a) => draftIds.includes(a.id));
  const invited = await announceCalendarChange(
    'invited',
    newlyPublished[0]!,
    newlyPublished.map((a) => a.startAt),
  );

  return { activities: await toSharedActivities(updated), invited };
}

/**
 * Creates a multi-day event with its days as drafts. Each day is a real event — its own stops and
 * roll call — so the day dates and titles come from the client, which knows the leader's time zone
 * and language. Days are all-day and approved by default: nobody re-confirms each morning.
 */
export async function createMultiDayEvent(
  groupId: string,
  requesterId: string,
  dto: CreateMultiDayEventDto,
) {
  await assertGroupLeader(groupId, requesterId);

  const result = await prisma.$transaction(async (tx) => {
    const multiDay = await tx.multiDayEvent.create({
      data: { groupId, title: dto.title, description: dto.description, createdBy: requesterId },
    });
    const days = [];
    for (const day of dto.days) {
      days.push(
        await tx.activity.create({
          data: {
            groupId,
            multiDayEventId: multiDay.id,
            title: day.title,
            startAt: new Date(day.startAt),
            endAt: new Date(day.endAt),
            allDay: true,
            timeZone: day.timeZone ?? null,
            transportMode: dto.transportMode,
            requiresRsvp: dto.requiresRsvp,
            createdBy: requesterId,
            status: 'draft',
          },
        }),
      );
    }
    return { multiDay, days };
  });

  return {
    multiDayEvent: toSharedMultiDayEvent(result.multiDay),
    activities: await toSharedActivities(result.days),
  };
}

function toSharedMultiDayEvent(multiDay: MultiDayEvent): SharedMultiDayEvent {
  return {
    id: multiDay.id,
    groupId: multiDay.groupId,
    title: multiDay.title,
    description: multiDay.description,
  };
}

/** The group's multi-day events. Members only get those with a day they are allowed to see. */
export async function listMultiDayEvents(groupId: string, requesterId: string) {
  const group = await assertMembership(groupId, requesterId);
  const isLeader = group.leaderId === requesterId;
  const events = await prisma.multiDayEvent.findMany({
    where: {
      groupId,
      ...(isLeader ? {} : { days: { some: { status: { not: 'draft' } } } }),
    },
    orderBy: { createdAt: 'asc' },
  });
  return events.map(toSharedMultiDayEvent);
}

/** Publishes every still-draft day of a multi-day event at once: one summary push per member and
 * one calendar entry spanning the days, rather than a notification and an email per day. */
export async function publishMultiDayEvent(multiDayEventId: string, requesterId: string) {
  const multiDay = await prisma.multiDayEvent.findUnique({
    where: { id: multiDayEventId },
    include: { days: true },
  });
  if (!multiDay) {
    throw new HttpError(404, 'multi_day_event_not_found');
  }
  const group = await assertGroupLeader(multiDay.groupId, requesterId);

  const drafts = multiDay.days.filter((d) => d.status === 'draft');
  if (drafts.length === 0) {
    throw new HttpError(409, 'multi_day_all_published');
  }

  const members = await prisma.groupMember.findMany({
    where: { groupId: multiDay.groupId, status: 'active' },
    include: { user: { include: { pushTokens: true } } },
  });

  const updated = await prisma.$transaction(async (tx) => {
    await tx.activity.updateMany({
      where: { id: { in: drafts.map((d) => d.id) } },
      data: { status: 'published', publishedAt: new Date() },
    });
    await tx.rsvp.createMany({
      data: drafts.flatMap((day) =>
        members.map((member) => ({
          activityId: day.id,
          userId: member.userId,
          status: day.requiresRsvp ? ('pending' as const) : ('approved' as const),
        })),
      ),
      skipDuplicates: true,
    });
    return tx.activity.findMany({
      where: { multiDayEventId },
      orderBy: { startAt: 'asc' },
    });
  });

  await sendPushNotifications(
    members
      .filter((m) => m.userId !== requesterId)
      .flatMap((m) => {
        const locale = toLocale(m.user.locale);
        return m.user.pushTokens.map((token) => ({
          to: token.expoPushToken,
          title: pushText(locale, 'multiDayPublishedTitle', { group: isolate(group.name) }),
          body: pushText(locale, 'multiDayPublishedBody', {
            title: isolate(multiDay.title),
            count: drafts.length,
          }),
          data: { type: 'multi_day_published', multiDayEventId, groupId: multiDay.groupId },
        }));
      }),
  );

  const invited = await announceMultiDayChange('invited', multiDayEventId);
  return { activities: await toSharedActivities(updated), invited };
}

async function loadMultiDayForLeader(multiDayEventId: string, requesterId: string) {
  const multiDay = await prisma.multiDayEvent.findUnique({
    where: { id: multiDayEventId },
    include: { days: { orderBy: { startAt: 'asc' } } },
  });
  if (!multiDay) {
    throw new HttpError(404, 'multi_day_event_not_found');
  }
  await assertGroupLeader(multiDay.groupId, requesterId);
  // The days carry their status as it is right now, since "has a day started" is what move and
  // delete ask of them.
  const ctx = await loadStatusContext(multiDay.days);
  return {
    ...multiDay,
    days: multiDay.days.map((day) => ({ ...day, status: statusOf(day, ctx) })),
  };
}

/** The zone a stored event runs in, given the two levels above it. */
function inheritedZoneOf(activity: { timeZone: string | null }, inherited?: InheritedZones): string | null {
  return resolveTimeZone({ activity: activity.timeZone, group: inherited?.group, leader: inherited?.leader });
}

/** Moving needs a zone even when none is set: UTC, as the server always assumed before. */
const SHIFT_FALLBACK_ZONE = 'UTC';

/** Days are titled "<event> · Day n". Renaming the event renames the days that still carry its
 * old title as a prefix; a day the leader titled by hand is left alone. */
function retitleDay(dayTitle: string, oldTitle: string, newTitle: string): string {
  return oldTitle !== newTitle && dayTitle.startsWith(oldTitle)
    ? newTitle + dayTitle.slice(oldTitle.length)
    : dayTitle;
}

/** Renames and re-describes a multi-day event. Calendars follow once any day is published. */
export async function updateMultiDayEvent(
  multiDayEventId: string,
  requesterId: string,
  dto: UpdateMultiDayEventDto,
) {
  const multiDay = await loadMultiDayForLeader(multiDayEventId, requesterId);

  const title = dto.title ?? multiDay.title;
  const description = dto.description !== undefined ? dto.description || null : multiDay.description;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.multiDayEvent.update({
      where: { id: multiDayEventId },
      data: { title, description },
    });
    for (const day of multiDay.days) {
      const dayTitle = retitleDay(day.title, multiDay.title, title);
      if (dayTitle !== day.title) {
        await tx.activity.update({ where: { id: day.id }, data: { title: dayTitle } });
      }
    }
    return row;
  });

  const changed = title !== multiDay.title || description !== multiDay.description;
  let invited =
    changed && multiDay.days.some((d) => d.status !== 'draft')
      ? await announceMultiDayChange('updated', multiDayEventId)
      : 0;
  // Visitors to one day hold that day by itself, so a renamed day has to reach them separately.
  const renamed = multiDay.days.filter(
    (d) => d.status === 'published' && retitleDay(d.title, multiDay.title, title) !== d.title,
  );
  if (renamed.length > 0) {
    const rows = await prisma.activity.findMany({
      where: { id: { in: renamed.map((d) => d.id) } },
    });
    const visitors = await prepareDayVisitorInvitations('updated', rows);
    visitors.send();
    invited += visitors.count;
  }
  return { multiDayEvent: toSharedMultiDayEvent(updated), invited };
}

/**
 * Moves the whole event by whole calendar days, every day and every stop with it. Only an event
 * that hasn't started: once a day is running or over, the record shouldn't slide around.
 */
export async function moveMultiDayEvent(
  multiDayEventId: string,
  requesterId: string,
  dto: MoveMultiDayEventDto,
) {
  const multiDay = await loadMultiDayForLeader(multiDayEventId, requesterId);
  const inherited = (await loadInheritedZones([multiDay.groupId])).get(multiDay.groupId);

  if (multiDay.days.some((d) => d.status !== 'draft' && d.status !== 'published')) {
    throw new HttpError(409, 'multi_day_move_not_started_only');
  }

  // Each day moves in its own zone, so a trip that crosses zones keeps every day's wall clock.
  const moved = multiDay.days.map((day) => ({
    day,
    startAt: shiftDays(day.startAt, dto.shiftDays, inheritedZoneOf(day, inherited) ?? SHIFT_FALLBACK_ZONE),
    endAt: shiftDays(day.endAt, dto.shiftDays, inheritedZoneOf(day, inherited) ?? SHIFT_FALLBACK_ZONE),
  }));
  // Same rule as rescheduling one event: nothing that hasn't run can be planned into the past.
  if (dto.shiftDays !== 0 && moved.some((m) => m.startAt.getTime() < Date.now())) {
    throw new HttpError(400, 'schedule_in_past');
  }

  if (dto.shiftDays !== 0) {
    await prisma.$transaction(
      moved.map(({ day, startAt, endAt }) =>
        prisma.activity.update({ where: { id: day.id }, data: { startAt, endAt } }),
      ),
    );
    // Each stop keeps its distance from its day's start, even across a daylight-saving change.
    for (const { day, startAt } of moved) {
      await shiftMeetingPointTimes(day.id, startAt.getTime() - day.startAt.getTime());
    }
  }

  const activities = await prisma.activity.findMany({
    where: { multiDayEventId },
    orderBy: { startAt: 'asc' },
  });
  let invited =
    dto.shiftDays !== 0 && activities.some((a) => a.status !== 'draft')
      ? await announceMultiDayChange('updated', multiDayEventId)
      : 0;
  if (dto.shiftDays !== 0) {
    const visitors = await prepareDayVisitorInvitations(
      'updated',
      activities.filter((a) => a.status === 'published'),
    );
    visitors.send();
    invited += visitors.count;
  }
  return { activities: await toSharedActivities(activities), invited };
}

/**
 * A new multi-day event from an existing one: title, description, every day and every stop, as
 * drafts moved by `shiftDays`. It lands in `dto.groupId` — any group the leader runs, so a trip
 * can be run again for a new departure's group — or the source's own. RSVPs, attendance and
 * progress stay behind. Nothing is announced — drafts reach nobody.
 */
export async function copyMultiDayEvent(
  multiDayEventId: string,
  requesterId: string,
  dto: CopyMultiDayEventDto,
) {
  const source = await loadMultiDayForLeader(multiDayEventId, requesterId);

  const days = source.days.filter((d) => d.status !== 'cancelled');
  if (days.length === 0) {
    throw new HttpError(409, 'multi_day_nothing_to_copy');
  }

  const targetGroupId = dto.groupId ?? source.groupId;
  if (targetGroupId !== source.groupId) {
    await assertGroupLeader(targetGroupId, requesterId);
  }
  const zones = await loadInheritedZones([source.groupId, targetGroupId]);
  const sourceZones = zones.get(source.groupId);
  const targetZones = zones.get(targetGroupId);

  const title = dto.title ?? source.title;
  const created = await prisma.multiDayEvent.create({
    data: {
      groupId: targetGroupId,
      title,
      description: dto.description !== undefined ? dto.description || null : source.description,
      createdBy: requesterId,
    },
  });

  try {
    const copies = days.map((day) => {
      const dayZone = inheritedZoneOf(day, sourceZones);
      const shiftZone = dayZone ?? SHIFT_FALLBACK_ZONE;
      return {
        day,
        id: randomUUID(),
        startAt: shiftDays(day.startAt, dto.shiftDays, shiftZone),
        endAt: shiftDays(day.endAt, dto.shiftDays, shiftZone),
        // The copy keeps meaning the same place. If the target group would put it in a different
        // zone than the source did, the day carries its zone explicitly rather than drifting.
        timeZone:
          day.timeZone ??
          (dayZone !== null && dayZone !== inheritedZoneOf({ timeZone: null }, targetZones) ? dayZone : null),
      };
    });
    await prisma.activity.createMany({
      data: copies.map(({ day, id, startAt, endAt, timeZone }) => ({
        id,
        groupId: targetGroupId,
        multiDayEventId: created.id,
        title: retitleDay(day.title, source.title, title),
        description: day.description,
        startAt,
        endAt,
        allDay: day.allDay,
        timeZone,
        transportMode: day.transportMode,
        requiresRsvp: day.requiresRsvp,
        singleLocation: day.singleLocation,
        status: 'draft' as const,
        createdBy: requesterId,
      })),
    });
    for (const { day, id, startAt } of copies) {
      await copyMeetingPoints({
        fromActivityId: day.id,
        toActivityId: id,
        toGroupId: targetGroupId,
        createdBy: requesterId,
        deltaMs: startAt.getTime() - day.startAt.getTime(),
      });
    }
  } catch (err) {
    // Half a copy is worse than none: the leader would find a trip with some of its days.
    await prisma.activity.deleteMany({ where: { multiDayEventId: created.id } }).catch(() => undefined);
    await prisma.multiDayEvent.delete({ where: { id: created.id } }).catch(() => undefined);
    throw err;
  }

  const activities = await prisma.activity.findMany({
    where: { multiDayEventId: created.id },
    orderBy: { startAt: 'asc' },
  });
  return {
    multiDayEvent: toSharedMultiDayEvent(created),
    activities: await toSharedActivities(activities),
  };
}

/**
 * Deletes the event and all its days. Refused once a day is running or over — that is a record
 * (who was at which stop), and ending it is how it is closed. If it is on calendars, one
 * cancellation takes the whole entry off.
 */
export async function deleteMultiDayEvent(multiDayEventId: string, requesterId: string) {
  const multiDay = await loadMultiDayForLeader(multiDayEventId, requesterId);

  if (multiDay.days.some((d) => d.status === 'in_progress' || d.status === 'completed')) {
    throw new HttpError(409, 'multi_day_delete_not_started_only');
  }

  // Worked out first — once the days are gone there is nothing left to describe.
  const stillAhead = multiDay.days.some(
    (d) => d.status === 'published' && d.endAt.getTime() > Date.now(),
  );
  const cancellations = stillAhead
    ? await prepareMultiDayInvitations('cancelled', multiDayEventId).catch((error) => {
        console.error(`[calendar] could not prepare cancellations (${multiDayEventId})`, error);
        return null;
      })
    : null;

  const visitors = await prepareDayVisitorInvitations(
    'cancelled',
    multiDay.days.filter((d) => d.status === 'published' && d.endAt.getTime() > Date.now()),
  );

  await prisma.$transaction([
    prisma.activity.deleteMany({ where: { multiDayEventId } }),
    prisma.multiDayEvent.delete({ where: { id: multiDayEventId } }),
  ]);
  cancellations?.send();
  visitors.send();
  return { invited: (cancellations?.count ?? 0) + visitors.count };
}

/** A day of a multi-day event is on calendars as part of the one entry, so a change to it
 * re-sends that entry. */
async function announceDayChange(activity: Activity, change: 'invited' | 'updated') {
  if (!activity.multiDayEventId) return 0;
  return announceMultiDayChange(change, activity.multiDayEventId);
}

export async function updateActivity(activityId: string, requesterId: string, dto: UpdateActivityDto) {
  const activity = await getActivityOrThrow(activityId);
  await assertGroupLeader(activity.groupId, requesterId);

  // A patch may move only one end, so the range has to be re-checked against the stored value —
  // the schema can only compare the two when both are present in the request.
  const nextStartAt = dto.startAt !== undefined ? new Date(dto.startAt) : activity.startAt;
  const nextEndAt = dto.endAt !== undefined ? new Date(dto.endAt) : activity.endAt;
  if (nextEndAt <= nextStartAt) {
    throw new HttpError(400, 'end_before_start');
  }

  // An event that hasn't run yet can't be scheduled into the past. Once it has started or
  // finished, back-dating is allowed — that's a leader correcting the record, not planning.
  const notYetRun = activity.status === 'draft' || activity.status === 'published';
  if (notYetRun && dto.startAt !== undefined && nextStartAt.getTime() < Date.now()) {
    throw new HttpError(400, 'schedule_in_past');
  }

  const updated = await prisma.activity.update({
    where: { id: activityId },
    data: {
      ...(dto.title !== undefined ? { title: dto.title } : {}),
      ...(dto.description !== undefined ? { description: dto.description } : {}),
      ...(dto.startAt !== undefined ? { startAt: new Date(dto.startAt) } : {}),
      ...(dto.endAt !== undefined ? { endAt: new Date(dto.endAt) } : {}),
      ...(dto.allDay !== undefined ? { allDay: dto.allDay } : {}),
      // null clears the override, back to inheriting the group's zone.
      ...(dto.timeZone !== undefined ? { timeZone: dto.timeZone } : {}),
      ...(dto.transportMode !== undefined ? { transportMode: dto.transportMode } : {}),
      ...(dto.requiresRsvp !== undefined ? { requiresRsvp: dto.requiresRsvp } : {}),
      ...(dto.singleLocation !== undefined ? { singleLocation: dto.singleLocation } : {}),
    },
  });

  await shiftMeetingPointTimes(activityId, nextStartAt.getTime() - activity.startAt.getTime());

  if (dto.requiresRsvp !== undefined && dto.requiresRsvp !== activity.requiresRsvp) {
    await reconcileRsvpsToApprovalSetting(activityId, dto.requiresRsvp);
  }

  // Calendars follow a published event when what they show has changed. Drafts are on nobody's
  // calendar yet, and one that is running or over is past the point of rescheduling.
  const calendarChanged =
    updated.title !== activity.title ||
    updated.description !== activity.description ||
    updated.allDay !== activity.allDay ||
    updated.startAt.getTime() !== activity.startAt.getTime() ||
    updated.endAt.getTime() !== activity.endAt.getTime();
  let invited = 0;
  if (updated.status === 'published' && calendarChanged) {
    if (updated.multiDayEventId) {
      invited = await announceDayChange(updated, 'updated');
      const visitors = await prepareDayVisitorInvitations('updated', [updated]);
      visitors.send();
      invited += visitors.count;
    } else {
      invited = await announceCalendarChange('updated', updated);
    }
  }

  return { activity: await toSharedActivity(updated), invited };
}

/**
 * Brings existing replies into line when a leader flips "Approve attendance" on an activity that
 * has already been published. Without this the setting would only ever apply at publish time, so
 * changing it later would look like it worked and change nothing.
 *
 * `respondedAt` is what separates a real answer from a seeded one: it's null on rows created by
 * publishing and set the moment anybody — member or leader on their behalf — actually replies.
 * So a genuine "I'm coming" or "I can't make it" always survives the switch; only the rows nobody
 * ever touched get moved.
 */
async function reconcileRsvpsToApprovalSetting(activityId: string, requiresRsvp: boolean) {
  if (requiresRsvp) {
    // Now asking people to confirm: anyone auto-approved at publish hasn't actually said yes.
    await prisma.rsvp.updateMany({
      where: { activityId, status: 'approved', respondedAt: null },
      data: { status: 'pending' },
    });
    return;
  }

  // No longer asking: anyone who never replied counts as coming. Declines stand — someone who
  // said they can't make it doesn't get signed back up by a settings change.
  await prisma.rsvp.updateMany({
    where: { activityId, status: 'pending', respondedAt: null },
    data: { status: 'approved' },
  });
}

export async function publishActivity(activityId: string, requesterId: string) {
  const activity = await getActivityOrThrow(activityId);
  const group = await assertGroupLeader(activity.groupId, requesterId);

  if (activity.status !== 'draft') {
    throw new HttpError(409, 'publish_draft_only');
  }

  const members = await prisma.groupMember.findMany({
    where: { groupId: activity.groupId, status: 'active' },
    include: { user: { include: { pushTokens: true } } },
  });

  const updated = await prisma.$transaction(async (tx) => {
    const publishedActivity = await tx.activity.update({
      where: { id: activityId },
      data: { status: 'published', publishedAt: new Date() },
    });

    await tx.rsvp.createMany({
      data: members.map((member) => ({
        activityId,
        userId: member.userId,
        status: activity.requiresRsvp ? ('pending' as const) : ('approved' as const),
      })),
      skipDuplicates: true,
    });

    return publishedActivity;
  });

  await sendPushNotifications(
    members
      .filter((m) => m.userId !== requesterId)
      .flatMap((m) => {
        const locale = toLocale(m.user.locale);
        return m.user.pushTokens.map((token) => ({
          to: token.expoPushToken,
          title: pushText(locale, 'activityPublishedTitle', { group: isolate(group.name) }),
          body: pushText(locale, 'activityPublishedBody', { title: isolate(activity.title) }),
          // The group id is what lets a tap open the event (its screen lives under the group).
          data: { type: 'activity_published', activityId, groupId: activity.groupId },
        }));
      }),
  );

  let invited: number;
  if (updated.multiDayEventId) {
    // Publishing one day on its own: the first day puts the multi-day entry on calendars, later
    // ones move it.
    const othersOut = await prisma.activity.count({
      where: {
        multiDayEventId: updated.multiDayEventId,
        id: { not: updated.id },
        status: { not: 'draft' },
      },
    });
    invited = await announceDayChange(updated, othersOut > 0 ? 'updated' : 'invited');
  } else {
    invited = await announceCalendarChange('invited', updated);
  }

  return { activity: await toSharedActivity(updated), invited };
}

/**
 * "Start now": the leader opens the event ahead of its scheduled time. Events begin on their own
 * when their time comes, so this only matters for one that is early — it records the moment, and
 * everything that follows from "running" follows from it.
 */
export async function startActivity(activityId: string, requesterId: string) {
  const activity = await getActivityOrThrow(activityId);
  await assertGroupLeader(activity.groupId, requesterId);

  if (activity.status !== 'published' || (await withEffectiveStatus(activity)).status !== 'published') {
    throw new HttpError(409, 'start_published_only');
  }

  // Within a group, starting is a handover: the event that was running takes its leave the moment
  // this one begins, so a trip stays continuous and location sharing never lapses between them.
  // Another group's event is left alone — silently ending it would close sharing on people still
  // out there. Two events at once is the leader's to arrange; it is not refused.
  const now = new Date();
  const candidates = await prisma.activity.findMany({
    where: {
      groupId: activity.groupId,
      id: { not: activityId },
      status: 'published',
      endedAt: null,
      endAt: { gte: new Date(now.getTime() - 2 * 24 * 3_600_000) },
      OR: [{ startedAt: { not: null } }, { startAt: { lte: now } }],
    },
  });
  const ctx = await loadStatusContext(candidates);
  for (const running of candidates.filter((c) => statusOf(c, ctx, now) === 'in_progress')) {
    await prisma.activity.update({
      where: { id: running.id },
      data: { endedAt: now, leaderBroadcastUntil: null },
    });
  }

  const updated = await prisma.activity.update({
    where: { id: activityId },
    data: { startedAt: now },
  });
  return toSharedActivity(updated);
}

/**
 * "End activity": the leader closes the event before it would have closed itself. Location sharing
 * and pings stop working from here on — there's no reason to keep locating people after an event
 * is over (see locations/service.ts).
 */
export async function endActivity(activityId: string, requesterId: string) {
  const activity = await getActivityOrThrow(activityId);
  await assertGroupLeader(activity.groupId, requesterId);

  if (activity.status !== 'published' || (await withEffectiveStatus(activity)).status === 'completed') {
    throw new HttpError(409, 'end_published_or_running_only');
  }

  // Ending closes location sharing, and a live broadcast is the loudest form of it. The lease
  // would lapse on its own within the quarter hour, but "the event is over" should stop it now.
  const updated = await prisma.activity.update({
    where: { id: activityId },
    data: { endedAt: new Date(), leaderBroadcastUntil: null },
  });
  return toSharedActivity(updated);
}

export async function listActivities(groupId: string, requesterId: string) {
  const group = await assertMembership(groupId, requesterId);
  const isLeader = group.leaderId === requesterId;
  const activities = await prisma.activity.findMany({
    // Drafts are the leader's own planning space — members only see what's been published.
    where: { groupId, ...(isLeader ? {} : { status: { not: 'draft' } }) },
    orderBy: { startAt: 'asc' },
  });
  return toSharedActivities(activities);
}

/** How far back the timeline reaches, so a leader can still finish a roll call after the fact. */
const TIMELINE_LOOKBACK_DAYS = 7;

/**
 * Every activity the caller can act on, across all their groups, oldest first. This is what the
 * mobile home screen is built from — the leader's day is a timeline of events, not a list of groups.
 */
export async function listMyActivities(userId: string): Promise<ActivityWithGroup[]> {
  const groups = await prisma.group.findMany({
    where: { OR: [{ leaderId: userId }, { members: { some: { userId, status: 'active' } } }] },
    select: { id: true },
  });
  // Visitors are attached to one activity without belonging to its group, so pick those up too.
  const guestOf = await prisma.activityGuest.findMany({
    where: { userId },
    select: { activityId: true },
  });

  const since = new Date();
  since.setDate(since.getDate() - TIMELINE_LOOKBACK_DAYS);

  const activities = await prisma.activity.findMany({
    where: {
      endAt: { gte: since },
      OR: [
        { groupId: { in: groups.map((g) => g.id) } },
        { id: { in: guestOf.map((g) => g.activityId) } },
      ],
    },
    include: {
      group: {
        select: {
          id: true,
          name: true,
          leaderId: true,
          timeZone: true,
          leader: { select: { timeZone: true } },
        },
      },
      multiDayEvent: { select: { id: true, title: true } },
      // The caller's own RSVP only — enough to flag "you haven't replied" without loading everyone's.
      rsvps: { where: { userId }, select: { status: true } },
    },
    orderBy: { startAt: 'asc' },
  });

  const visible = activities.filter(
    (activity) => activity.group.leaderId === userId || activity.status !== 'draft',
  );
  const ctx = await loadStatusContext(visible);

  // "Day 3 of 5" counts the days the caller can see across the whole event, not just those inside
  // the timeline's window — a trip in its last days has most of its days behind the lookback.
  const eventIds = [...new Set(visible.map((a) => a.multiDayEventId).filter((id) => id !== null))];
  const siblings = eventIds.length
    ? await prisma.activity.findMany({
        where: { multiDayEventId: { in: eventIds } },
        select: { id: true, multiDayEventId: true, status: true, group: { select: { leaderId: true } } },
        orderBy: { startAt: 'asc' },
      })
    : [];
  const daysOf = new Map<string, string[]>();
  for (const day of siblings) {
    if (day.group.leaderId !== userId && day.status === 'draft') continue;
    daysOf.set(day.multiDayEventId!, [...(daysOf.get(day.multiDayEventId!) ?? []), day.id]);
  }

  return visible
    .map((activity) => {
      const days = activity.multiDayEvent ? (daysOf.get(activity.multiDayEvent.id) ?? []) : [];
      return {
        ...buildSharedActivity(activity, ctx),
        group: { id: activity.group.id, name: activity.group.name },
        multiDay: activity.multiDayEvent
          ? {
              id: activity.multiDayEvent.id,
              title: activity.multiDayEvent.title,
              dayNumber: days.indexOf(activity.id) + 1,
              dayCount: days.length,
            }
          : null,
        isLeader: activity.group.leaderId === userId,
        myRsvpStatus: activity.rsvps[0]?.status ?? null,
      };
    });
}

export async function getActivity(activityId: string, requesterId: string) {
  const activity = await assertActivityParticipant(activityId, requesterId);
  return toSharedActivity(activity);
}

export async function deleteActivity(activityId: string, requesterId: string) {
  const activity = await getActivityOrThrow(activityId);
  await assertGroupLeader(activity.groupId, requesterId);

  // Only an event that hasn't happened can be deleted. One that is running or over is a record —
  // who was at which stop, what a class is billed from — and ending it is how it is closed.
  const now = (await withEffectiveStatus(activity)).status;
  if (now === 'in_progress' || now === 'completed') {
    throw new HttpError(409, 'delete_not_started_only');
  }

  // Deleting an event people were invited to takes it off their calendars. The emails are worked
  // out first — once the row is gone there is no roster left to read.
  const stillAhead = activity.status === 'published' && activity.endAt.getTime() > Date.now();

  // A day of a multi-day event isn't on calendars by itself: removing it re-sends the one entry,
  // or cancels it when this was the last published day.
  if (activity.multiDayEventId) {
    const multiDayEventId = activity.multiDayEventId;
    const othersOut =
      (await prisma.activity.count({
        where: { multiDayEventId, id: { not: activityId }, status: { not: 'draft' } },
      })) > 0;
    const cancelEntry =
      stillAhead && !othersOut
        ? await prepareMultiDayInvitations('cancelled', multiDayEventId).catch((error) => {
            console.error(`[calendar] could not prepare cancellations (${activityId})`, error);
            return null;
          })
        : null;

    // Read before the row goes: its visitors go with it.
    const visitors = await prepareDayVisitorInvitations('cancelled', stillAhead ? [activity] : []);

    await prisma.activity.delete({ where: { id: activityId } });
    cancelEntry?.send();
    visitors.send();
    if (stillAhead && othersOut) {
      const moved = await announceMultiDayChange('updated', multiDayEventId);
      return { invited: moved + visitors.count };
    }
    return { invited: (cancelEntry?.count ?? 0) + visitors.count };
  }

  const sendCancellations = stillAhead
    ? await prepareCalendarInvitations('cancelled', activity).catch((error) => {
        console.error(`[calendar] could not prepare cancellations (${activityId})`, error);
        return null;
      })
    : null;

  await prisma.activity.delete({ where: { id: activityId } });
  sendCancellations?.send();
  // How many people a cancellation is going to, so the leader can be told.
  return { invited: sendCancellations?.count ?? 0 };
}
