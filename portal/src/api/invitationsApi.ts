import type {
  Invitation,
  InvitationPreview,
  InviteCandidate,
  InviteMemberDto,
} from '@meetingpnt/shared';
import { apiFetch } from './client.js';

export const invitationsApi = {
  /** Public: whoever opens an invitation link has no account yet, so this must not send auth. */
  preview: (token: string) =>
    apiFetch<InvitationPreview>(`/api/invitations/${token}`, { skipAuth: true }),
  invite: (groupId: string, dto: InviteMemberDto) =>
    apiFetch<
      { type: 'added'; emailFailed: boolean } | { type: 'invited'; invitation: Invitation }
    >(
      `/api/groups/${groupId}/invitations`,
      { method: 'POST', body: dto },
    ),
  listPending: (groupId: string) =>
    apiFetch<{ invitations: Invitation[] }>(`/api/groups/${groupId}/invitations`),
  listCandidates: (groupId: string) =>
    apiFetch<{ candidates: InviteCandidate[] }>(`/api/groups/${groupId}/invitations/candidates`),
  revoke: (invitationId: string) =>
    apiFetch<void>(`/api/invitations/${invitationId}`, { method: 'DELETE' }),
};
