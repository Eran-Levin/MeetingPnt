import type {
  Company,
  CompanyInvitePreview,
  CompanyPerson,
  CompanyPersonDto,
} from '@meetingpnt/shared';
import { apiFetch } from './client.js';

export interface AddPersonResult {
  outcome: 'added' | 'invited';
  emailFailed: boolean;
}

/** Add, resend, remove on one list: a company's office staff, or its leaders. */
function peopleApi(base: string) {
  return {
    add: (dto: CompanyPersonDto) => apiFetch<AddPersonResult>(base, { method: 'POST', body: dto }),
    resend: (personId: string) =>
      apiFetch<void>(`${base}/${personId}/resend`, { method: 'POST' }),
    remove: (personId: string) => apiFetch<void>(`${base}/${personId}`, { method: 'DELETE' }),
  };
}

export type CompanyPeopleApi = ReturnType<typeof peopleApi>;

export const companiesApi = {
  list: () => apiFetch<{ companies: Company[] }>('/api/admin/companies'),
  create: (name: string) =>
    apiFetch<{ company: Company }>('/api/admin/companies', { method: 'POST', body: { name } }),
  rename: (id: string, name: string) =>
    apiFetch<void>(`/api/admin/companies/${id}`, { method: 'PATCH', body: { name } }),
  remove: (id: string) => apiFetch<void>(`/api/admin/companies/${id}`, { method: 'DELETE' }),
  staff: (id: string) => peopleApi(`/api/admin/companies/${id}/staff`),

  mine: () =>
    apiFetch<{ company: { id: string; name: string }; leaders: CompanyPerson[] }>(
      '/api/operator/company',
    ),
  leaders: peopleApi('/api/operator/leaders'),

  previewInvite: (token: string) =>
    apiFetch<CompanyInvitePreview>(`/api/company-invitations/${encodeURIComponent(token)}`, {
      skipAuth: true,
    }),
};
