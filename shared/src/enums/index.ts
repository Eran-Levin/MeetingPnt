export const Role = {
  Admin: 'admin',
  Leader: 'leader',
  /** Office staff of a tour company. Does everything a leader does, plus their company's screens. */
  Operator: 'operator',
  User: 'user',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

/** Whether this account gets the leader's side of the apps: groups, planning, running events. */
export const canLead = (role: Role | undefined) =>
  role === 'leader' || role === 'operator' || role === 'admin';

export const GroupStatus = {
  Planned: 'planned',
  InProgress: 'in_progress',
  Completed: 'completed',
} as const;
export type GroupStatus = (typeof GroupStatus)[keyof typeof GroupStatus];

export const GroupChatMode = {
  Announcements: 'announcements',
  TwoWay: 'two_way',
} as const;
export type GroupChatMode = (typeof GroupChatMode)[keyof typeof GroupChatMode];

export const GroupMemberStatus = {
  Active: 'active',
  Removed: 'removed',
} as const;
export type GroupMemberStatus = (typeof GroupMemberStatus)[keyof typeof GroupMemberStatus];

export const InvitationStatus = {
  Pending: 'pending',
  Accepted: 'accepted',
  Expired: 'expired',
  Revoked: 'revoked',
} as const;
export type InvitationStatus = (typeof InvitationStatus)[keyof typeof InvitationStatus];

export const ActivityStatus = {
  Draft: 'draft',
  Published: 'published',
  InProgress: 'in_progress',
  Completed: 'completed',
  Cancelled: 'cancelled',
} as const;
export type ActivityStatus = (typeof ActivityStatus)[keyof typeof ActivityStatus];

export const TransportMode = {
  Driving: 'driving',
  Walking: 'walking',
  Bicycling: 'bicycling',
  Transit: 'transit',
} as const;
export type TransportMode = (typeof TransportMode)[keyof typeof TransportMode];

export const RsvpStatus = {
  Pending: 'pending',
  Approved: 'approved',
  Declined: 'declined',
} as const;
export type RsvpStatus = (typeof RsvpStatus)[keyof typeof RsvpStatus];

export const LocationSource = {
  Omw: 'omw',
  PingResponse: 'ping_response',
  /** A fix from the leader's live "follow me" broadcast. Carries no ETA — the leader isn't
   * travelling to the meeting point, they're what everyone else is heading towards. */
  LeaderBroadcast: 'leader_broadcast',
} as const;
export type LocationSource = (typeof LocationSource)[keyof typeof LocationSource];

export const AttendanceStatus = {
  Present: 'present',
  Absent: 'absent',
} as const;
export type AttendanceStatus = (typeof AttendanceStatus)[keyof typeof AttendanceStatus];

/**
 * UI languages. A person's locale is set by the leader who brought them in — a Hebrew-speaking
 * guide's roster reads Hebrew — and each person can change their own. It governs the app's own
 * words and the dates; what leaders type (group, event and place names) is never translated.
 */
export const Locale = {
  English: 'en',
  Hebrew: 'he',
} as const;
export type Locale = (typeof Locale)[keyof typeof Locale];
export const DEFAULT_LOCALE: Locale = Locale.English;
export const LOCALES: readonly Locale[] = Object.values(Locale);

/**
 * The app a person navigates with when they tap "Directions". A personal preference: it changes
 * only where *they* are sent. Everything else (planning, the leader's live position) stays on
 * Google Maps, which is also what the ETA is computed with.
 */
export const NavApp = {
  GoogleMaps: 'google_maps',
  Waze: 'waze',
} as const;
export type NavApp = (typeof NavApp)[keyof typeof NavApp];
export const DEFAULT_NAV_APP: NavApp = NavApp.GoogleMaps;
export const NAV_APPS: readonly NavApp[] = Object.values(NavApp);

const RTL_LOCALES: readonly Locale[] = [Locale.Hebrew];
export function isRtlLocale(locale: string | null | undefined): boolean {
  return RTL_LOCALES.includes(locale as Locale);
}
