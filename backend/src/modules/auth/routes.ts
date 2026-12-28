import { Router } from 'express';
import type { Request, Response } from 'express';
import { forgotPasswordSchema, loginSchema, registerSchema, resetPasswordSchema } from '@meetingpnt/shared';
import { env } from '../../config/env.js';
import { clientIp } from '../../lib/clientIp.js';
import { authenticate } from '../../middleware/authenticate.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { validate } from '../../middleware/validate.js';
import { parseDurationMs } from '../../lib/duration.js';
import { limitRegistration, withSignInLimit } from './limits.js';
import * as authService from './service.js';
import { requestPasswordReset, resetPassword } from './passwordReset.js';
import { resendVerificationLink, verifyEmail } from './emailVerification.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'refreshToken';

function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: parseDurationMs(env.JWT_REFRESH_EXPIRES_IN),
    path: '/api/auth',
  });
}

function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
}

function extractRefreshToken(req: Request): string | undefined {
  return req.cookies?.[REFRESH_COOKIE] ?? req.body?.refreshToken;
}

authRouter.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    limitRegistration(clientIp(req), !!(req.body.invitationToken || req.body.companyInviteToken));
    const { user, accessToken, refreshToken } = await authService.register(req.body);
    setRefreshCookie(res, refreshToken);
    res.status(201).json({ user, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const { user, accessToken, refreshToken } = await withSignInLimit(
      req.body.email,
      clientIp(req),
      () => authService.login(req.body),
    );
    setRefreshCookie(res, refreshToken);
    res.json({ user, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const token = extractRefreshToken(req);
    if (!token) {
      throw new HttpError(401, 'missing_refresh_token');
    }
    const { user, accessToken, refreshToken } = await authService.refresh(token);
    setRefreshCookie(res, refreshToken);
    res.json({ user, accessToken, refreshToken });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const token = extractRefreshToken(req);
    if (token) {
      const pushToken = req.body?.pushToken;
      await authService.logout(token, typeof pushToken === 'string' ? pushToken : undefined);
    }
    clearRefreshCookie(res);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// Public: the link is opened from an email, often in a browser that isn't signed in.
authRouter.post('/verify-email', async (req, res, next) => {
  try {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    res.json({ user: await verifyEmail(token) });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verification-email', authenticate, async (req, res, next) => {
  try {
    await resendVerificationLink(req.user!.id);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

// Public, and answers 204 whether or not the address has an account.
authRouter.post('/forgot-password', validate(forgotPasswordSchema), async (req, res, next) => {
  try {
    await requestPasswordReset(req.body.email, clientIp(req));
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.post('/reset-password', validate(resetPasswordSchema), async (req, res, next) => {
  try {
    await resetPassword(req.body.token, req.body.password);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticate, async (req, res, next) => {
  try {
    const user = await authService.me(req.user!.id);
    res.json({ user });
  } catch (err) {
    next(err);
  }
});
