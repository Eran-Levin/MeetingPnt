import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { hashPassword } from '../../lib/password.js';
import { sendPasswordResetEmail } from '../../lib/resendClient.js';
import { toLocale } from '../../lib/userName.js';
import { HttpError } from '../../middleware/errorHandler.js';
import { claimCompanyInvites } from '../companies/service.js';

/**
 * Forgetting a password. The link is a signed token like the email-confirmation one (own secret, so
 * it can't double as a sign-in token) with two additions:
 * - it lives an hour, not a week: whoever reads that mailbox can take the account;
 * - it carries a fingerprint of the password it was issued against, so using it — or any other
 *   change of password — retires it. Single-use without storing anything.
 */

const LINK_VALID_FOR = '1h';
const secret = `${env.JWT_ACCESS_SECRET}:reset-password`;

interface ResetClaims {
  sub: string;
  email: string;
  /** Which password this link was issued against. */
  pwd: string;
}

const fingerprint = (passwordHash: string) =>
  createHash('sha256').update(passwordHash).digest('hex').slice(0, 24);

/**
 * Limits, held in memory like the confirmation email's: a restart forgetting them costs a few
 * extra emails. Each send is one of a daily allowance, and this endpoint is open to anyone.
 * Per address the excess is skipped *silently* — telling the caller would reveal the address has
 * an account — while per IP is refused outright, which says nothing about any address.
 */
const PER_ADDRESS_GAP_MS = 60_000;
const PER_IP_WINDOW_MS = 15 * 60_000;
const PER_IP_MAX = 8;
const lastSentAt = new Map<string, number>();
const ipHits = new Map<string, number[]>();

function prune(now: number) {
  for (const [key, at] of lastSentAt) if (now - at > PER_ADDRESS_GAP_MS) lastSentAt.delete(key);
  for (const [ip, hits] of ipHits) {
    const recent = hits.filter((at) => now - at < PER_IP_WINDOW_MS);
    if (recent.length) ipHits.set(ip, recent);
    else ipHits.delete(ip);
  }
}

/**
 * Sends the reset link if the address has an account that can use one. Returns nothing either way:
 * the caller answers the same. Throws only for the IP limit and for an email that could not leave.
 */
export async function requestPasswordReset(emailInput: string, ip: string) {
  const now = Date.now();
  prune(now);
  const hits = ipHits.get(ip) ?? [];
  if (hits.length >= PER_IP_MAX) throw new HttpError(429, 'too_many_requests');
  ipHits.set(ip, [...hits, now]);

  const email = emailInput.trim();
  const user = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
  // A placeholder is a roster slot with no account of its own: nobody to sign in, nothing to reset.
  if (!user || user.isPlaceholder) return;
  if (now - (lastSentAt.get(user.id) ?? 0) < PER_ADDRESS_GAP_MS) return;
  lastSentAt.set(user.id, now);

  const token = jwt.sign(
    { sub: user.id, email: user.email, pwd: fingerprint(user.passwordHash) } satisfies ResetClaims,
    secret,
    { expiresIn: LINK_VALID_FOR } as jwt.SignOptions,
  );
  try {
    await sendPasswordResetEmail({
      to: user.email,
      locale: toLocale(user.locale),
      resetUrl: `${env.PORTAL_URL}/reset-password?token=${encodeURIComponent(token)}`,
    });
  } catch (err) {
    lastSentAt.delete(user.id); // it never left, so the next try isn't "too soon"
    throw err;
  }
}

/** Opening the link and choosing a password. Signs the account out everywhere else. */
export async function resetPassword(token: string, password: string) {
  let claims: ResetClaims;
  try {
    claims = jwt.verify(token, secret) as ResetClaims;
  } catch {
    throw new HttpError(400, 'reset_link_invalid');
  }
  const user = await prisma.user.findUnique({ where: { id: claims.sub } });
  if (
    !user ||
    user.isPlaceholder ||
    user.email.toLowerCase() !== claims.email.toLowerCase() ||
    fingerprint(user.passwordHash) !== claims.pwd
  ) {
    throw new HttpError(400, 'reset_link_invalid');
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashPassword(password),
        // Reading the link out of that mailbox is proof of the address, as confirming it is.
        ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }),
      },
    }),
    prisma.refreshToken.deleteMany({ where: { userId: user.id } }),
  ]);
  if (!user.emailVerifiedAt) await claimCompanyInvites(user.id);
}
