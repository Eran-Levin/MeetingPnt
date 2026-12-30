import type {
  ActivityParticipation,
  AttendanceWithUser,
  RollCallEntry,
  UpdateAttendanceDto,
} from '@meetingpnt/shared';
import { apiFetch } from './client';

export const attendanceApi = {
  /** Who to expect at this meeting point, with their RSVP and whether they've been marked. */
  rollCall: (meetingPointId: string) =>
    apiFetch<{ entries: RollCallEntry[] }>(
      `/api/meeting-points/${meetingPointId}/attendance/roll-call`,
    ),
  /** All roll calls for an activity, keyed by meeting point id. */
  listForActivity: (activityId: string) =>
    apiFetch<{ attendance: Record<string, AttendanceWithUser[]> }>(
      `/api/activities/${activityId}/attendance`,
    ),
  /** Derived across meeting points: attended if present at any of them. */
  participation: (activityId: string) =>
    apiFetch<{ participation: ActivityParticipation[] }>(
      `/api/activities/${activityId}/participation`,
    ),
  /** Called through `markAttendance` in services/pendingMarks, which keeps marks made without signal. */
  mark: (meetingPointId: string, entries: UpdateAttendanceDto['entries']) =>
    apiFetch<{ attendance: AttendanceWithUser[] }>(
      `/api/meeting-points/${meetingPointId}/attendance`,
      { method: 'PUT', body: { entries } },
    ),
  /** A member or visitor leaving an event that is under way. */
  leave: (activityId: string) =>
    apiFetch<{ left: true }>(`/api/activities/${activityId}/leave`, { method: 'POST' }),
  /** Whether I've already left the stop the group is at. */
  haveILeft: (activityId: string) =>
    apiFetch<{ left: boolean }>(`/api/activities/${activityId}/attendance/me`),
};
