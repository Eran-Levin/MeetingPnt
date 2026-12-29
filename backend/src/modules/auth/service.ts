import type { LoginDto, RegisterDto } from '@meetingpnt/shared';
import { prisma } from '../../db/prisma.js';
import { env } from '../../config/env.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { parseDurationMs } from '../../lib/duration.js';
import { signAccessToken } from '../../lib/jwt.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { generateRefreshToken, hashRefreshToken } from '../../lib/refreshToken.js';
import { consumeInvitation, findPendingInvitationByToken } from '../invitations/service.js';
import { toSharedUser } from '../../lib/userName.js';
import type { User } from '@prisma/client';
import { sendVerificationLink } from './emailVerification.js';
import { assertInviteFor, claimCompanyInvites } from '../companies/service.js';

/** `replaces`: ids of the refresh tokens the new one takes over from. */
async function issueTokens(user: User, replaces: string[] = []) {
  const accessToken = signAccessToken({ sub: user.id, role: user.role });
  const { raw, hash } = generateRefreshToken();

  const created = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + parseDurationMs(env.JWT_REFRESH_EXPIRES_IN)),
    },
  });
  if (replaces.length > 0) {
    await prisma.refreshToken.updateMany({
      where: { id: { in: replaces } },
      data: { revokedAt: new Date(), replacedById: created.id },
    });
  }

  return { accessToken, refreshToken: raw };
}

/**
 * Signing up from a tour company's invitation link. The link proves the address, and what they
 * become (leader or office staff) comes from the lists waiting for it.
 */
async function registerFromCompanyInvite(input: RegisterDto, companyInviteToken: string) {
  await assertInviteFor(companyInviteToken, input.email);
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  // An account nobody confirmed doesn't outrank the person who holds the mailbox.
  if (existing && !existing.isPlaceholder && existing.emailVerifiedAt) {
    throw new HttpError(409, 'email_taken');
  }

  const data = {
    passwordHash: await hashPassword(input.password),
    firstName: input.firstName,
    lastName: input.lastName,
    emailVerifiedAt: new Date(),
  };
  // A placeholder or unconfirmed account is claimed in place, as in `register`. Whoever was signed
  // in to it before is signed out.
  if (existing) {
    await prisma.$transaction([
      prisma.refreshToken.deleteMany({ where: { userId: existing.id } }),
      prisma.pushToken.deleteMany({ where: { userId: existing.id } }),
    ]);
  }
  const created = existing
    ? await prisma.user.update({
        where: { id: existing.id },
        data: { ...data, phone: input.phone ?? existing.phone, isPlaceholder: false },
      })
    : await prisma.user.create({
        data: { ...data, email: input.email, phone: input.phone, locale: input.locale ?? 'en' },
      });

  await claimCompanyInvites(created.id);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: created.id } });
  const tokens = await issueTokens(user);
  return { user: toSharedUser(user), ...tokens };
}

export async function register(input: RegisterDto) {
  if (input.companyInviteToken) {
    return registerFromCompanyInvite(input, input.companyInviteToken);
  }

  // Every account starts from a link emailed to its address, or is a leader who then has to confirm
  // it. A bare sign-up would be an address nobody has checked, treated as if somebody had.
  const invitation = input.invitationToken
    ? await findPendingInvitationByToken(input.invitationToken)
    : null;
  if (input.invitationToken) {
    if (!invitation) throw new HttpError(410, 'invitation_expired');
    if (invitation.email.toLowerCase() !== input.email.toLowerCase()) {
      throw new HttpError(400, 'invitation_email_mismatch');
    }
  } else if (!input.asLeader) {
    throw new HttpError(403, 'registration_needs_invitation');
  }

  // A party member invited with an email already has a placeholder User waiting for them (so
  // the roster/RSVP/attendance already work for them) — registering claims that row in place
  // rather than creating a second account, which is why this runs before the usual
  // email-already-taken check below: the placeholder legitimately already owns that email.
  if (input.invitationToken) {
    if (invitation?.claimsUserId) {
      const placeholder = await prisma.user.findUnique({ where: { id: invitation.claimsUserId } });
      if (placeholder?.isPlaceholder) {
        const passwordHash = await hashPassword(input.password);
        const user = await prisma.user.update({
          where: { id: placeholder.id },
          data: {
            email: input.email,
            passwordHash,
            firstName: input.firstName,
            lastName: input.lastName,
            phone: input.phone ?? placeholder.phone,
            isPlaceholder: false,
            emailVerifiedAt: new Date(),
          },
        });
        await consumeInvitation(input.invitationToken, user.email, user.id);
        await claimCompanyInvites(user.id);
        const current = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
        const tokens = await issueTokens(current);
        return { user: toSharedUser(current), ...tokens };
      }
    }
  }

  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new HttpError(409, 'email_taken');
  }

  const passwordHash = await hashPassword(input.password);
  // Brought in by a leader (or a rep who was) — start in their language; the person can change it.
  const inviter = invitation
    ? await prisma.user.findUnique({
        where: { id: invitation.invitedBy },
        select: { locale: true },
      })
    : null;
  // Without a link, this is "Start leading": the one address nobody has vouched for yet.
  const selfRegisteredLeader = !input.invitationToken;
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      locale: inviter?.locale ?? input.locale ?? 'en',
      role: selfRegisteredLeader ? 'leader' : 'user',
      emailVerifiedAt: selfRegisteredLeader ? null : new Date(),
    },
  });

  if (selfRegisteredLeader) {
    // The account exists either way. If the email can't leave, the screen they land on has a
    // "send it again" button, and that one does report the failure.
    await sendVerificationLink(user).catch((error) =>
      console.error(`[auth] verification email failed for new leader ${user.id}`, error),
    );
  }

  let current = user;
  if (input.invitationToken) {
    await consumeInvitation(input.invitationToken, user.email, user.id);
    // The link was sent to this address, so whatever else waits for it is theirs too.
    await claimCompanyInvites(user.id);
    current = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  }

  const tokens = await issueTokens(current);
  return { user: toSharedUser(current), ...tokens };
}

export async function login(input: LoginDto) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user || !(await verifyPassword(user.passwordHash, input.password))) {
    throw new HttpError(401, 'invalid_credentials');
  }

  const tokens = await issueTokens(user);
  return { user: toSharedUser(user), ...tokens };
}

/**
 * Each refresh token is used once and swapped for a new one. The answer can get lost, though (no
 * signal, app closed while the server wakes, two tabs asking at once), leaving the client with only
 * the old token. So the old one keeps working until the new one is used, which proves it arrived.
 */
export async function refresh(rawToken: string) {
  const tokenHash = hashRefreshToken(rawToken);
  const stored = await prisma.refreshToken.findFirst({ where: { tokenHash } });

  if (!stored || stored.expiresAt < new Date()) {
    throw new HttpError(401, 'invalid_refresh_token');
  }

  const replaces = [stored.id];
  if (stored.revokedAt) {
    const successor = stored.replacedById
      ? await prisma.refreshToken.findUnique({ where: { id: stored.replacedById } })
      : null;
    if (!successor || successor.revokedAt) {
      throw new HttpError(401, 'invalid_refresh_token');
    }
    replaces.push(successor.id);
  }

  const user = await prisma.user.findUnique({ where: { id: stored.userId } });
  if (!user) {
    throw new HttpError(401, 'invalid_refresh_token');
  }

  const tokens = await issueTokens(user, replaces);
  return { user: toSharedUser(user), ...tokens };
}

/** `pushToken` is the phone being signed out; it stops getting this account's notifications. */
export async function logout(rawToken: string, pushToken?: string) {
  const tokenHash = hashRefreshToken(rawToken);
  const session = await prisma.refreshToken.findFirst({ where: { tokenHash } });
  if (!session) return;
  if (pushToken) {
    // Only this account's: by the time this arrives, someone else may have signed in on the phone.
    await prisma.pushToken.deleteMany({
      where: { userId: session.userId, expoPushToken: pushToken },
    });
  }
  // Its successor too, or this token could still be swapped for a new one (see `refresh`).
  const ids = session.replacedById ? [session.id, session.replacedById] : [session.id];
  await prisma.refreshToken.updateMany({
    where: { id: { in: ids }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function me(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw new HttpError(404, 'user_not_found');
  }
  return toSharedUser(user);
}
