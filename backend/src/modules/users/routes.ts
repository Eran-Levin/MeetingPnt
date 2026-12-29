import { Router } from 'express';
import multer from 'multer';
import {
  pushTokenFailureSchema,
  pushTokenSchema,
  updateLocaleSchema,
  updateNavAppSchema,
  updateTimeZoneSchema,
} from '@meetingpnt/shared';
import type { PushTokenDto, PushTokenFailureDto } from '@meetingpnt/shared';
import { prisma } from '../../db/prisma.js';
import { isSupportedImageMime, saveImage } from '../../lib/storage.js';
import { toSharedUser } from '../../lib/userName.js';
import { authenticate } from '../../middleware/authenticate.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
});

export const usersRouter = Router();

usersRouter.use(authenticate);

/**
 * A photo of themselves, taken on the phone. Returns the whole user rather than the URL, so the
 * client replaces its session user instead of patching a field into it.
 */
usersRouter.put('/me/avatar', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new HttpError(400, 'no_image');
    }
    if (!isSupportedImageMime(req.file.mimetype)) {
      throw new HttpError(400, 'unsupported_image');
    }
    const avatarUrl = await saveImage(req.file.buffer, req.file.mimetype);
    const user = await prisma.user.update({ where: { id: req.user!.id }, data: { avatarUrl } });
    res.json({ user: toSharedUser(user) });
  } catch (err) {
    next(err);
  }
});

/** The old file stays on disk — nothing else points at it, and losing a photo to a failed write
 * is worse than an orphan. A sweep can collect them (see BACKLOG). */
usersRouter.delete('/me/avatar', async (req, res, next) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { avatarUrl: null },
    });
    res.json({ user: toSharedUser(user) });
  } catch (err) {
    next(err);
  }
});

usersRouter.put('/me/locale', validate(updateLocaleSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { locale: req.body.locale },
    });
    res.json({ user: toSharedUser(user) });
  } catch (err) {
    next(err);
  }
});

usersRouter.put('/me/nav-app', validate(updateNavAppSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { navApp: req.body.navApp },
    });
    res.json({ user: toSharedUser(user) });
  } catch (err) {
    next(err);
  }
});

/** The leader's default time zone. Groups and events inherit it unless they set their own. */
usersRouter.put('/me/time-zone', validate(updateTimeZoneSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { timeZone: req.body.timeZone },
    });
    res.json({ user: toSharedUser(user) });
  } catch (err) {
    next(err);
  }
});

usersRouter.post('/push-token', validate(pushTokenSchema), async (req, res, next) => {
  try {
    const userId = req.user!.id;
    const { expoPushToken, platform } = req.body as PushTokenDto;
    await prisma.$transaction([
      // A phone notifies whoever is signed in on it now, not everyone who ever was.
      prisma.pushToken.deleteMany({ where: { expoPushToken, userId: { not: userId } } }),
      prisma.pushToken.upsert({
        where: { userId_expoPushToken: { userId, expoPushToken } },
        create: { userId, expoPushToken, platform },
        update: { platform },
      }),
    ]);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

/** Only a log line: it answers "why didn't I get the notification" when someone asks. */
usersRouter.post('/push-token/failure', validate(pushTokenFailureSchema), (req, res) => {
  const { reason, detail, platform } = req.body as PushTokenFailureDto;
  // Quoted, so text from a phone can't pass for a log line of its own.
  const quoted = detail ? `: ${JSON.stringify(detail)}` : '';
  console.warn(`[push] user ${req.user!.id} (${platform}) can't get notifications: ${reason}${quoted}`);
  res.status(204).send();
});
