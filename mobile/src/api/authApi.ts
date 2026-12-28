import type { AuthResponse, LoginDto, RegisterDto, User } from '@meetingpnt/shared';
import { apiFetch } from './client';

export const authApi = {
  login: (dto: LoginDto) =>
    apiFetch<AuthResponse>('/api/auth/login', { method: 'POST', body: dto, skipAuth: true }),
  register: (dto: RegisterDto) =>
    apiFetch<AuthResponse>('/api/auth/register', { method: 'POST', body: dto, skipAuth: true }),
  refresh: (refreshToken: string) =>
    apiFetch<AuthResponse>('/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
      skipAuth: true,
    }),
  /** `pushToken` is this phone's, so the account's notifications stop coming to it. */
  logout: (refreshToken: string, pushToken?: string) =>
    apiFetch<void>('/api/auth/logout', {
      method: 'POST',
      body: { refreshToken, pushToken },
      skipAuth: true,
    }),
  forgotPassword: (email: string) =>
    apiFetch<void>('/api/auth/forgot-password', { method: 'POST', body: { email }, skipAuth: true }),
  me: () => apiFetch<{ user: User }>('/api/auth/me'),
};
