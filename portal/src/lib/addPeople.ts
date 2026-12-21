import type { InviteCandidate } from '@meetingpnt/shared';

/** What happened when several picked people were added one after another. */
export interface AddOutcome {
  added: InviteCandidate[];
  /** Added, but the email telling them couldn't be sent. */
  unmailed: InviteCandidate[];
  failed: { person: InviteCandidate; error: unknown }[];
}

/** A picked person's details, as the invite endpoints take them. */
export function contactOf(person: InviteCandidate) {
  return {
    email: person.email,
    firstName: person.firstName,
    lastName: person.lastName,
    ...(person.phone ? { phone: person.phone } : {}),
  };
}

export const fullName = (person: { firstName: string; lastName: string }) =>
  `${person.firstName} ${person.lastName}`.trim();

/**
 * Adds each person in turn — one at a time, so their emails don't all leave at once — and carries on
 * past a failure, so one refusal doesn't hold back the rest.
 */
export async function addPeople(
  people: InviteCandidate[],
  add: (person: InviteCandidate) => Promise<{ emailFailed?: boolean }>,
): Promise<AddOutcome> {
  const outcome: AddOutcome = { added: [], unmailed: [], failed: [] };
  for (const person of people) {
    try {
      const result = await add(person);
      outcome.added.push(person);
      if (result.emailFailed) outcome.unmailed.push(person);
    } catch (error) {
      outcome.failed.push({ person, error });
    }
  }
  return outcome;
}
