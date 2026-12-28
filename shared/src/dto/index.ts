import type { z } from 'zod';
import type {
  addPartyMembersSchema,
  attendanceEntrySchema,
  createActivitySchema,
  createMultiDayEventSchema,
  multiDayRsvpSchema,
  updateMultiDayEventSchema,
  moveMultiDayEventSchema,
  copyMultiDayEventSchema,
  createGroupSchema,
  createMeetingPointSchema,
  duplicateGroupSchema,
  inviteMemberSchema,
  loginSchema,
  meetingPointTemplateSchema,
  omwLocationSchema,
  partyMemberSchema,
  pingRequestSchema,
  pingResponseSchema,
  pushTokenFailureSchema,
  pushTokenSchema,
  recurrenceRuleSchema,
  registerSchema,
  roleElevationSchema,
  rsvpUpdateSchema,
  sendMessageSchema,
  updateActivitySchema,
  updateAttendanceSchema,
  updateGroupSchema,
  updateMeetingPointSchema,
  updateTimeZoneSchema,
} from '../schemas/index.js';
import type { User } from '../types/index.js';

export type RegisterDto = z.infer<typeof registerSchema>;
export type LoginDto = z.infer<typeof loginSchema>;
export type RoleElevationDto = z.infer<typeof roleElevationSchema>;
export type CreateGroupDto = z.infer<typeof createGroupSchema>;
export type DuplicateGroupDto = z.input<typeof duplicateGroupSchema>;
export type UpdateGroupDto = z.infer<typeof updateGroupSchema>;
export type InviteMemberDto = z.infer<typeof inviteMemberSchema>;
export type PartyMemberDto = z.infer<typeof partyMemberSchema>;
export type AddPartyMembersDto = z.infer<typeof addPartyMembersSchema>;
export type RecurrenceRuleDto = z.infer<typeof recurrenceRuleSchema>;
export type MeetingPointTemplateDto = z.infer<typeof meetingPointTemplateSchema>;
export type CreateActivityDto = z.infer<typeof createActivitySchema>;
export type CreateMultiDayEventDto = z.infer<typeof createMultiDayEventSchema>;
export type MultiDayRsvpDto = z.infer<typeof multiDayRsvpSchema>;
export type UpdateMultiDayEventDto = z.infer<typeof updateMultiDayEventSchema>;
export type MoveMultiDayEventDto = z.infer<typeof moveMultiDayEventSchema>;
export type CopyMultiDayEventDto = z.infer<typeof copyMultiDayEventSchema>;
export type UpdateActivityDto =z.infer<typeof updateActivitySchema>;
export type RsvpUpdateDto = z.infer<typeof rsvpUpdateSchema>;
export type CreateMeetingPointDto = z.infer<typeof createMeetingPointSchema>;
export type UpdateMeetingPointDto = z.infer<typeof updateMeetingPointSchema>;
export type OmwLocationDto = z.infer<typeof omwLocationSchema>;
export type PingRequestDto = z.infer<typeof pingRequestSchema>;
export type PingResponseDto = z.infer<typeof pingResponseSchema>;
export type PushTokenDto = z.infer<typeof pushTokenSchema>;
export type PushTokenFailureDto = z.infer<typeof pushTokenFailureSchema>;
export type AttendanceEntryDto = z.infer<typeof attendanceEntrySchema>;
export type UpdateAttendanceDto = z.infer<typeof updateAttendanceSchema>;
export type SendMessageDto = z.infer<typeof sendMessageSchema>;

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
export type UpdateTimeZoneDto = z.infer<typeof updateTimeZoneSchema>;
