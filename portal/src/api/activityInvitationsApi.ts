import type {
  ActivityGuestWithUser,
  Invitation,
  InviteCandidate,
  InviteMemberDto,
} from '@meetingpnt/shared';
import { apiFetch } from './client.js';

export const activityInvitationsApi = {
  invite: (activityId: string, dto: InviteMemberDto) =>
    apiFetch<
      { type: 'added'; emailFailed: boolean } | { type: 'invited'; invitation: Invitation }
    >(
      `/api/activities/${activityId}/invitations`,
      { method: 'POST', body: dto },
    ),
  listPending: (activityId: string) =>
    apiFetch<{ invitations: Invitation[] }>(`/api/activities/${activityId}/invitations`),
  listCandidates: (activityId: string) =>
    apiFetch<{ candidates: InviteCandidate[] }>(
      `/api/activities/${activityId}/invitations/candidates`,
    ),
  listGuests: (activityId: string) =>
    apiFetch<{ guests: ActivityGuestWithUser[] }>(`/api/activities/${activityId}/guests`),
};
