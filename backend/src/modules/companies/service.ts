import { createHash, randomBytes } from 'node:crypto';
import type {
  Company as SharedCompany,
  CompanyInvitePreview,
  CompanyPerson as SharedCompanyPerson,
  CompanyPersonDto,
} from '@meetingpnt/shared';
import type { CompanyPerson, CompanyPersonKind, User, UserRole } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../db/prisma.js';
import { isUndeliverable, sendCompanyEmail } from '../../lib/resendClient.js';
import { toLocale } from '../../lib/userName.js';
import { HttpError } from '../../middleware/errorHandler.js';

/**
 * Tour operators (MPNT-37). A company has office staff, managed by the admin, and a list of leaders,
 * managed by that staff. Both are `CompanyPerson` rows: with a `userId` it is someone on the list,
 * without one it is an invitation waiting for them to create an account.
 *
 * Being on a list never owns anything. Removing someone deletes the row; their account, groups and
 * events are untouched.
 */

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const hashToken = (raw: string) => createHash('sha256').update(raw).digest('hex');

/**
 * An account that can go on a list: a real one whose address is confirmed. Anything else — a roster
 * placeholder, a sign-up never confirmed — is treated as "not registered" and sent the link.
 */
const isConfirmed = (user: User) => !user.isPlaceholder && user.emailVerifiedAt !== null;

type PersonWithUser = CompanyPerson & { user: User | null };

function toSharedPerson(person: PersonWithUser): SharedCompanyPerson {
  // Once they have an account, their own name and address are the true ones.
  const source = person.user ?? person;
  return {
    id: person.id,
    email: source.email,
    firstName: source.firstName,
    lastName: source.lastName,
    avatarUrl: person.user?.avatarUrl ?? null,
    status: person.user ? 'active' : 'invited',
  };
}

async function listPeople(companyId: string, kind: CompanyPersonKind) {
  const people = await prisma.companyPerson.findMany({
    where: { companyId, kind },
    include: { user: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
  });
  return people.map(toSharedPerson);
}

async function requireCompany(companyId: string) {
  const company = await prisma.company.findUnique({ where: { id: companyId } });
  if (!company) throw new HttpError(404, 'company_not_found');
  return company;
}

export async function listCompanies(): Promise<SharedCompany[]> {
  const companies = await prisma.company.findMany({
    include: {
      people: {
        where: { kind: 'staff' },
        include: { user: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      },
    },
    orderBy: { name: 'asc' },
  });
  return companies.map((c) => ({ id: c.id, name: c.name, staff: c.people.map(toSharedPerson) }));
}

export async function createCompany(name: string) {
  const company = await prisma.company.create({ data: { name } });
  return { id: company.id, name: company.name, staff: [] };
}

export async function renameCompany(companyId: string, name: string) {
  await requireCompany(companyId);
  await prisma.company.update({ where: { id: companyId }, data: { name } });
}

export async function deleteCompany(companyId: string, actorId: string) {
  await requireCompany(companyId);
  const staff = await prisma.companyPerson.findMany({ where: { companyId, kind: 'staff' } });
  // One at a time, so each gets their earlier role back.
  for (const person of staff) await removePerson(companyId, 'staff', person.id, actorId);
  await prisma.company.delete({ where: { id: companyId } });
}

async function setRole(actorId: string, user: User, role: UserRole) {
  if (user.role === role) return;
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { role } }),
    prisma.auditLog.create({
      data: {
        actorId,
        targetId: user.id,
        action: 'role_change',
        fromValue: user.role,
        toValue: role,
      },
    }),
  ]);
}

/** Puts an existing account on a list, raising its role to what the list needs. */
async function attach(personId: string, kind: CompanyPersonKind, user: User, actorId: string) {
  await prisma.companyPerson.update({
    where: { id: personId },
    data: {
      userId: user.id,
      tokenHash: null,
      expiresAt: null,
      previousRole: kind === 'staff' ? user.role : null,
    },
  });
  // An admin stays an admin, and an operator added to a leader list stays an operator.
  if (kind === 'staff' && user.role !== 'admin') await setRole(actorId, user, 'operator');
  if (kind === 'leader' && user.role === 'user') await setRole(actorId, user, 'leader');
}

/** Office staff belong to one company: their screens have no "which company" to choose. */
async function assertNotStaffElsewhere(companyId: string, email: string, userId?: string) {
  const elsewhere = await prisma.companyPerson.findFirst({
    where: {
      kind: 'staff',
      companyId: { not: companyId },
      OR: [{ email }, ...(userId ? [{ userId }] : [])],
    },
  });
  if (elsewhere) throw new HttpError(409, 'company_staff_elsewhere');
}

async function sendInvite(person: CompanyPerson, companyName: string, actorId: string) {
  const rawToken = randomBytes(32).toString('hex');
  await prisma.companyPerson.update({
    where: { id: person.id },
    data: { tokenHash: hashToken(rawToken), expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
  });
  // Nothing says what an invitee reads yet; whoever is inviting them is the best guess.
  const actor = await prisma.user.findUnique({ where: { id: actorId } });
  await sendCompanyEmail({
    to: person.email,
    locale: toLocale(actor?.locale ?? 'en'),
    companyName,
    kind: person.kind,
    registered: false,
    url: `${env.PORTAL_URL}/register?company=${rawToken}`,
  });
}

/** Someone with an account was put on a list: tell them. It stands even if the email can't leave. */
async function tellAdded(user: User, companyName: string, kind: CompanyPersonKind) {
  if (isUndeliverable(user.email)) return { emailFailed: false };
  try {
    await sendCompanyEmail({
      to: user.email,
      locale: toLocale(user.locale),
      companyName,
      kind,
      registered: true,
      url: `${env.PORTAL_URL}/login`,
    });
    return { emailFailed: false };
  } catch (error) {
    console.error(`[companies] could not tell ${user.id} they were added`, error);
    return { emailFailed: true };
  }
}

export async function addPerson(
  companyId: string,
  kind: CompanyPersonKind,
  dto: CompanyPersonDto,
  actorId: string,
): Promise<{ outcome: 'added' | 'invited'; emailFailed: boolean }> {
  const company = await requireCompany(companyId);
  const found = await prisma.user.findUnique({ where: { email: dto.email } });
  const user = found && isConfirmed(found) ? found : null;

  const listed = await prisma.companyPerson.findFirst({
    where: { companyId, kind, OR: [{ email: dto.email }, ...(user ? [{ userId: user.id }] : [])] },
  });
  if (listed) throw new HttpError(409, 'company_already_listed');
  if (kind === 'staff') await assertNotStaffElsewhere(companyId, dto.email, user?.id);

  const person = await prisma.companyPerson.create({
    data: {
      companyId,
      kind,
      email: dto.email,
      firstName: dto.firstName,
      lastName: dto.lastName,
    },
  });

  if (user) {
    await attach(person.id, kind, user, actorId);
    return { outcome: 'added', ...(await tellAdded(user, company.name, kind)) };
  }

  try {
    await sendInvite(person, company.name, actorId);
  } catch (error) {
    // "Invited" with no email sent is worse than nothing — see `sendOrUndo` in invitations.
    await prisma.companyPerson.delete({ where: { id: person.id } });
    throw error;
  }
  return { outcome: 'invited', emailFailed: false };
}

async function requirePerson(companyId: string, kind: CompanyPersonKind, personId: string) {
  const person = await prisma.companyPerson.findFirst({
    where: { id: personId, companyId, kind },
    include: { user: true, company: true },
  });
  if (!person) throw new HttpError(404, 'company_person_not_found');
  return person;
}

export async function resendInvite(
  companyId: string,
  kind: CompanyPersonKind,
  personId: string,
  actorId: string,
) {
  const person = await requirePerson(companyId, kind, personId);
  if (person.user) return;
  // They may have signed up some other way since: then there is nothing to register.
  const user = await prisma.user.findUnique({ where: { email: person.email } });
  if (user && isConfirmed(user)) {
    await attach(person.id, kind, user, actorId);
    await tellAdded(user, person.company.name, kind);
    return;
  }
  await sendInvite(person, person.company.name, actorId);
}

export async function removePerson(
  companyId: string,
  kind: CompanyPersonKind,
  personId: string,
  actorId: string,
) {
  const person = await requirePerson(companyId, kind, personId);
  await prisma.companyPerson.delete({ where: { id: person.id } });

  // Leaving a leader list changes nothing about the account. Leaving the office staff ends the
  // operator role, back to what they were — or to leader if they have since got something to lead.
  const user = person.user;
  if (kind !== 'staff' || user?.role !== 'operator') return;
  const [groupsLed, leaderEntries] = await Promise.all([
    prisma.group.count({ where: { leaderId: user.id } }),
    prisma.companyPerson.count({ where: { userId: user.id, kind: 'leader' } }),
  ]);
  const leads = person.previousRole === 'leader' || groupsLed > 0 || leaderEntries > 0;
  await setRole(actorId, user, leads ? 'leader' : 'user');
}

/**
 * The company the signed-in person works for. Read from the database on every request, not from
 * the token, so removing someone takes effect at once.
 */
export async function requireStaffCompany(userId: string) {
  const entry = await prisma.companyPerson.findFirst({
    where: {
      userId,
      kind: 'staff',
      user: { role: { in: ['operator', 'admin'] }, emailVerifiedAt: { not: null } },
    },
    include: { company: true },
  });
  if (!entry) throw new HttpError(403, 'not_company_staff');
  return entry.company;
}

export async function getOperatorCompany(userId: string) {
  const company = await requireStaffCompany(userId);
  return {
    company: { id: company.id, name: company.name },
    leaders: await listPeople(company.id, 'leader'),
  };
}

async function findPendingInvite(rawToken: string) {
  const person = await prisma.companyPerson.findUnique({
    where: { tokenHash: hashToken(rawToken) },
    include: { company: true },
  });
  if (!person || person.userId || !person.expiresAt || person.expiresAt < new Date()) return null;
  return person;
}

export async function previewInvite(rawToken: string): Promise<CompanyInvitePreview> {
  const person = await findPendingInvite(rawToken);
  if (!person) throw new HttpError(410, 'invitation_expired');
  return {
    companyName: person.company.name,
    kind: person.kind,
    email: person.email,
    firstName: person.firstName,
    lastName: person.lastName,
  };
}

/** Registration with a company link: the link has to be good, and for this address. */
export async function assertInviteFor(rawToken: string, email: string) {
  const person = await findPendingInvite(rawToken);
  if (!person) throw new HttpError(410, 'invitation_expired');
  if (person.email.toLowerCase() !== email.toLowerCase()) {
    throw new HttpError(400, 'invitation_email_mismatch');
  }
}

/**
 * Gives a new account everything waiting for its address. Call this ONLY once the address is proven
 * to be theirs (they opened a link sent to it) — a sign-up form alone proves nothing, and one of
 * these lists grants the operator role.
 */
export async function claimCompanyInvites(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !isConfirmed(user)) return;
  const waiting = await prisma.companyPerson.findMany({
    where: { email: user.email, userId: null },
    // Staff first: becoming an operator already covers being a leader.
    orderBy: { kind: 'asc' },
  });
  for (const person of waiting) {
    const current = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await attach(person.id, person.kind, current, userId);
  }
}
