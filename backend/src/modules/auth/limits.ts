import { createAttemptLimit } from '../../lib/attemptLimit.js';
import { HttpError } from '../../middleware/errorHandler.js';

const QUARTER_HOUR_MS = 15 * 60_000;

/**
 * Only failed sign-ins count, because a whole group can share one address: a class on the studio's
 * Wi-Fi, or walkers on one mobile network. So the per-address limit is loose and the per-account
 * one does the work against guessing a single person's password.
 */
const failuresPerAccount = createAttemptLimit({ max: 10, windowMs: QUARTER_HOUR_MS });
const failuresPerIp = createAttemptLimit({ max: 50, windowMs: QUARTER_HOUR_MS });

const accountKey = (email: string) => email.trim().toLowerCase();

/**
 * Runs one sign-in attempt under the limits. It is counted before the password is checked and taken
 * back if it succeeds; counting afterwards would let any number of simultaneous guesses through.
 * Unknown addresses are counted the same, so being limited says nothing about who has an account.
 */
export async function withSignInLimit<T>(email: string, ip: string, attempt: () => Promise<T>) {
  const account = accountKey(email);
  failuresPerAccount.check(account);
  failuresPerIp.check(ip);
  const takeBack = [failuresPerAccount.count(account), failuresPerIp.count(ip)];
  try {
    const result = await attempt();
    takeBack.forEach((undo) => undo());
    failuresPerAccount.clear(account);
    return result;
  } catch (err) {
    // The database being down is not a wrong password.
    if (!(err instanceof HttpError)) takeBack.forEach((undo) => undo());
    throw err;
  }
}

/** Someone who has just chosen a new password by email shouldn't still be locked out by the old one. */
export function clearSignInFailures(email: string) {
  failuresPerAccount.clear(accountKey(email));
}

/** Loose enough for a group registering together from their invitations, on one Wi-Fi. */
const registrationsPerIp = createAttemptLimit({ max: 40, windowMs: QUARTER_HOUR_MS });

/** "Start leading" needs no invitation and sends an email, out of a daily allowance everyone shares. */
const newLeadersPerIp = createAttemptLimit({ max: 5, windowMs: 60 * 60_000 });

export function limitRegistration(ip: string, hasInvitation: boolean) {
  registrationsPerIp.check(ip);
  if (!hasInvitation) newLeadersPerIp.check(ip);
  registrationsPerIp.count(ip);
  if (!hasInvitation) newLeadersPerIp.count(ip);
}

/** Every reset link is an email too. */
const resetsPerIp = createAttemptLimit({ max: 8, windowMs: QUARTER_HOUR_MS });

export function limitPasswordReset(ip: string) {
  resetsPerIp.check(ip);
  resetsPerIp.count(ip);
}
