import type {
  ActivityParticipation,
  Attendance as SharedAttendance,
  AttendanceWithUser,
  RollCallEntry,
  UpdateAttendanceDto,
} from '@meetingpnt/shared';
import type { Attendance, User } from '@prisma/client';
import {
  getCurrentMeetingPoint,
  getMeetingPointById,
  listArrivedMeetingPoints,
  listMeetingPoints,
} from '../../db/geo.js';
import { prisma } from '../../db/prisma.js';
import { getCurrentStop, withEffectiveStatus } from '../activities/status.js';
import { displayName } from '../../lib/userName.js';
import { HttpError } from '../../middleware/errorHandler.js';

function toSharedAttendance(record: Attendance): SharedAttendance {
  return {
    id: record.id,
    meetingPointId: record.meetingPointId,
    userId: record.userId,
    status: record.status,
    markedBy: record.markedBy,
    markedAt: record.markedAt.toISOString(),
  };
}

function withUser(record: Attendance & { user: User }): AttendanceWithUser {
  return {
    ...toSharedAttendance(record),
    user: { id: record.user.id, name: displayName(record.user), email: record.user.email },
  };
}

async function assertActivityLeader(activityId: string, requesterId: string) {
  const activity = await prisma.activity.findUnique({ where: { id: activityId } });
  if (!activity) {
    throw new HttpError(404, 'activity_not_found');
  }
  const group = await prisma.group.findUnique({ where: { id: activity.groupId } });
  if (!group || group.leaderId !== requesterId) {
    throw new HttpError(403, 'leader_only_attendance');
  }
  return activity;
}

/** Resolves the meeting point and checks the caller leads the activity it belongs to. */
async function assertMeetingPointLeader(meetingPointId: string, requesterId: string) {
  const meetingPoint = await getMeetingPointById(meetingPointId);
  if (!meetingPoint || !meetingPoint.activityId) {
    throw new HttpError(404, 'meeting_point_not_found');
  }
  await assertActivityLeader(meetingPoint.activityId, requesterId);
  return meetingPoint;
}

export async function updateAttendance(
  meetingPointId: string,
  requesterId: string,
  dto: UpdateAttendanceDto,
): Promise<AttendanceWithUser[]> {
  await assertMeetingPointLeader(meetingPointId, requesterId);

  await prisma.$transaction(
    dto.entries.flatMap(({ userId, status, unlessLeft }) => {
      // Only a member leaving marks themselves, so "not marked by me" is how a departure looks.
      const mine = { meetingPointId, userId, ...(unlessLeft ? { markedBy: requesterId } : {}) };
      if (status === null) return [prisma.attendance.deleteMany({ where: mine })];
      return [
        prisma.attendance.updateMany({
          where: mine,
          data: { status, markedBy: requesterId, markedAt: new Date() },
        }),
        prisma.attendance.createMany({
          data: [{ meetingPointId, userId, status, markedBy: requesterId }],
          skipDuplicates: true,
        }),
      ];
    }),
  );

  return listAttendance(meetingPointId, requesterId);
}

export async function listAttendance(
  meetingPointId: string,
  requesterId: string,
): Promise<AttendanceWithUser[]> {
  await assertMeetingPointLeader(meetingPointId, requesterId);

  const records = await prisma.attendance.findMany({
    where: { meetingPointId },
    include: { user: true },
    orderBy: { markedAt: 'desc' },
  });
  return records.map(withUser);
}

/** Every attendance record across an activity's meeting points, keyed by meeting point. */
export async function listActivityAttendance(
  activityId: string,
  requesterId: string,
): Promise<Record<string, AttendanceWithUser[]>> {
  await assertActivityLeader(activityId, requesterId);

  const meetingPoints = await listMeetingPoints(activityId);
  if (meetingPoints.length === 0) return {};

  const records = await prisma.attendance.findMany({
    where: { meetingPointId: { in: meetingPoints.map((mp) => mp.id) } },
    include: { user: true },
    orderBy: { markedAt: 'desc' },
  });

  const byMeetingPoint: Record<string, AttendanceWithUser[]> = {};
  for (const mp of meetingPoints) byMeetingPoint[mp.id] = [];
  for (const record of records) byMeetingPoint[record.meetingPointId]?.push(withUser(record));
  return byMeetingPoint;
}

/**
 * Who the leader should be looking for at this meeting point, with their RSVP and whether
 * they've been ticked off yet.
 *
 * The roster narrows as the group moves. At the first meeting point it's everyone who hasn't
 * declined — members and visitors alike. At every later point it's only the people who were
 * actually present at the previous one, so a leader who has moved on isn't still chasing
 * someone who went home.
 *
 * "Previous" means the stop before this one *among those the group actually reached*, not the one
 * before it in the itinerary. Now that a leader can plan stops in advance and then skip one, the
 * preceding planned stop may never have been visited and would have no attendance at all —
 * carrying forward from it would empty the roster and hide everyone who is standing right there.
 */
export async function getRollCall(
  meetingPointId: string,
  requesterId: string,
): Promise<RollCallEntry[]> {
  const meetingPoint = await assertMeetingPointLeader(meetingPointId, requesterId);
  const activityId = meetingPoint.activityId!;

  const points = await listArrivedMeetingPoints(activityId);
  const index = points.findIndex((p) => p.id === meetingPointId);
  const previous = index > 0 ? points[index - 1] : undefined;

  const [rsvps, guests, attendanceHere, attendanceBefore] = await Promise.all([
    prisma.rsvp.findMany({ where: { activityId }, include: { user: true } }),
    prisma.activityGuest.findMany({ where: { activityId }, include: { user: true } }),
    prisma.attendance.findMany({ where: { meetingPointId } }),
    previous
      ? prisma.attendance.findMany({ where: { meetingPointId: previous.id, status: 'present' } })
      : Promise.resolve([]),
  ]);

  const guestIds = new Set(guests.map((g) => g.userId));
  const rsvpByUser = new Map(rsvps.map((r) => [r.userId, r]));
  const attendanceByUser = new Map(attendanceHere.map((a) => [a.userId, a.status]));

  // Everyone who could plausibly be here, before narrowing.
  const candidates = new Map<string, User>();
  for (const rsvp of rsvps) candidates.set(rsvp.userId, rsvp.user);
  for (const guest of guests) candidates.set(guest.userId, guest.user);

  const carriedForward = new Set(attendanceBefore.map((a) => a.userId));

  return [...candidates.values()]
    .filter((user) => {
      if (previous) return carriedForward.has(user.id);
      return rsvpByUser.get(user.id)?.status !== 'declined';
    })
    .map((user) => ({
      user: {
        id: user.id,
        name: displayName(user),
        email: user.email,
        avatarUrl: user.avatarUrl,
      },
      isVisitor: guestIds.has(user.id),
      rsvpStatus: rsvpByUser.get(user.id)?.status ?? 'pending',
      attendance: attendanceByUser.get(user.id) ?? null,
    }))
    .sort((a, b) => {
      // Unmarked first — they're the ones still needing a decision.
      if ((a.attendance === null) !== (b.attendance === null)) return a.attendance === null ? -1 : 1;
      return a.user.name.localeCompare(b.user.name);
    });
}

/** Activity-level participation, derived rather than stored: present at any meeting point
 * counts as having attended, which keeps single-point activities behaving as before. */
export async function listActivityParticipation(
  activityId: string,
  requesterId: string,
): Promise<ActivityParticipation[]> {
  await assertActivityLeader(activityId, requesterId);

  const meetingPoints = await listMeetingPoints(activityId);
  const records =
    meetingPoints.length > 0
      ? await prisma.attendance.findMany({
          where: { meetingPointId: { in: meetingPoints.map((mp) => mp.id) }, status: 'present' },
          include: { user: true },
        })
      : [];

  const byUser = new Map<string, { user: User; presentCount: number }>();
  for (const record of records) {
    const existing = byUser.get(record.userId);
    if (existing) existing.presentCount += 1;
    else byUser.set(record.userId, { user: record.user, presentCount: 1 });
  }

  return [...byUser.values()]
    .map(({ user, presentCount }) => ({
      user: { id: user.id, name: displayName(user), email: user.email },
      attended: presentCount > 0,
      presentCount,
      totalMeetingPoints: meetingPoints.length,
    }))
    .sort((a, b) => a.user.name.localeCompare(b.user.name));
}

/**
 * A member or visitor leaving an event that is under way. Recorded as `absent` at the stop the
 * group is at, marked by the person themselves — which is all the roll call needs: the roster
 * only carries forward people who were present at the previous stop, so they drop off every later
 * one without any other bookkeeping, and the leader sees "Left" instead of chasing them.
 * Attendance at earlier stops is untouched, so they still count as having attended.
 */
export async function leaveActivity(activityId: string, userId: string): Promise<void> {
  const activity = await prisma.activity.findUnique({
    where: { id: activityId },
    include: { group: true },
  });
  if (!activity) throw new HttpError(404, 'activity_not_found');
  if (activity.group.leaderId === userId) throw new HttpError(403, 'leader_cannot_leave');
  if ((await withEffectiveStatus(activity)).status !== 'in_progress') {
    throw new HttpError(409, 'leave_only_while_running');
  }

  const [rsvp, guest] = await Promise.all([
    prisma.rsvp.findUnique({ where: { activityId_userId: { activityId, userId } } }),
    prisma.activityGuest.findFirst({ where: { activityId, userId } }),
  ]);
  if (rsvp?.status !== 'approved' && !guest) throw new HttpError(403, 'not_attending');

  const current = await getCurrentStop(activityId);
  if (!current) throw new HttpError(409, 'no_meeting_point_yet');

  await prisma.attendance.upsert({
    where: { meetingPointId_userId: { meetingPointId: current.id, userId } },
    create: { meetingPointId: current.id, userId, status: 'absent', markedBy: userId },
    update: { status: 'absent', markedBy: userId, markedAt: new Date() },
  });
}

/**
 * Whether someone has left this event: marked absent at some stop and not present at the stop the
 * group is at now. Not just "absent here" — the roster narrows as the group moves, so the person
 * who left at stop 1 has no row at stop 2 and must still count as gone. Location sharing keys off
 * this, so a member who leaves stops being findable.
 */
export async function hasLeft(activityId: string, userId: string): Promise<boolean> {
  const points = await listMeetingPoints(activityId);
  if (points.length === 0) return false;
  const current = await getCurrentStop(activityId);
  const records = await prisma.attendance.findMany({
    where: { userId, meetingPointId: { in: points.map((p) => p.id) } },
    select: { meetingPointId: true, status: true },
  });
  if (records.some((r) => r.meetingPointId === current?.id && r.status === 'present')) return false;
  return records.some((r) => r.status === 'absent');
}
