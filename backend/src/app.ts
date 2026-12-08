import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { corsOrigins } from './config/env.js';
import { uploadsRouter } from './lib/uploads.js';
import { errorHandler } from './middleware/errorHandler.js';
import { adminRouter } from './modules/admin/routes.js';
import {
  adminCompaniesRouter,
  companyInvitationsRouter,
  operatorRouter,
} from './modules/companies/routes.js';
import {
  activityAttendanceRouter,
  meetingPointAttendanceRouter,
} from './modules/attendance/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { calendarFeedRouter, calendarFeedSettingsRouter } from './modules/calendar/routes.js';
import { chatRouter } from './modules/chat/routes.js';
import { directMessagesRouter } from './modules/directMessages/routes.js';
import { groupsRouter } from './modules/groups/routes.js';
import {
  activitiesRouter,
  groupActivitiesRouter,
  groupMultiDayEventsRouter,
  multiDayEventsRouter,
} from './modules/activities/routes.js';
import {
  activityInvitationsRouter,
  groupInvitationsRouter,
  invitationsRouter,
} from './modules/invitations/routes.js';
import { locationsRouter } from './modules/locations/routes.js';
import {
  activityMeetingPointsRouter,
  meetingPointsRouter,
} from './modules/meetingPoints/routes.js';
import { partiesRouter } from './modules/parties/routes.js';
import { rsvpsRouter } from './modules/rsvps/routes.js';
import { usersRouter } from './modules/users/routes.js';

export function createApp() {
  const app = express();

  // Behind a hosting proxy (Render/Cloudflare), the TLS terminates upstream. Without this Express
  // sees a plain-http request and silently drops the `secure` refresh cookie.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json());
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Local disk or, for a private bucket, fetched from it — see lib/uploads.ts.
  app.use('/uploads', uploadsRouter());

  // Public by design: a calendar app fetching a subscription can't log in. See modules/calendar.
  app.use('/calendar', calendarFeedRouter);

  app.use('/api/auth', authRouter);
  app.use('/api/admin/companies', adminCompaniesRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/operator', operatorRouter);
  app.use('/api/company-invitations', companyInvitationsRouter);
  app.use('/api/groups', groupsRouter);
  app.use('/api/groups', chatRouter);
  app.use('/api/groups/:groupId/invitations', groupInvitationsRouter);
  app.use('/api/invitations', invitationsRouter);
  app.use('/api/parties', partiesRouter);
  app.use('/api/groups/:groupId/activities', groupActivitiesRouter);
  app.use('/api/groups/:groupId/multi-day-events', groupMultiDayEventsRouter);
  app.use('/api/multi-day-events', multiDayEventsRouter);
  app.use('/api/activities', activitiesRouter);
  app.use('/api/activities', rsvpsRouter);
  app.use('/api/activities', activityAttendanceRouter);
  app.use('/api/activities/:activityId/meeting-points', activityMeetingPointsRouter);
  app.use('/api/meeting-points/:meetingPointId/attendance', meetingPointAttendanceRouter);
  app.use('/api/meeting-points', meetingPointsRouter);
  app.use('/api/activities', locationsRouter);
  app.use('/api/activities/:activityId', activityInvitationsRouter);
  app.use('/api/users/me/calendar-feed', calendarFeedSettingsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/direct-messages', directMessagesRouter);

  app.use(errorHandler);

  return app;
}
