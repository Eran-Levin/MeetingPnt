import type { InviteCandidate } from '@meetingpnt/shared';
import { useId, useState } from 'react';
import { useTranslation } from '../i18n/index.js';
import { TextField } from './ui/TextField.js';

interface Props {
  /** People the leader already knows who can be added here. */
  people: InviteCandidate[];
  firstName: string;
  lastName: string;
  email: string;
  onChange: (fields: Partial<Record<'firstName' | 'lastName' | 'email' | 'phone', string>>) => void;
  /** Placeholders instead of labels, for the compact visitor form. */
  compact?: boolean;
  className?: string;
}

const startsWith = (value: string, typed: string) =>
  value.toLocaleLowerCase().startsWith(typed.trim().toLocaleLowerCase());

/**
 * The first and last name fields of an invite form, with a list of known people underneath. The
 * leader types someone new, or picks from the list — which narrows by first name, then last name —
 * and the rest of the form fills itself in.
 */
export function PersonNameFields({
  people,
  firstName,
  lastName,
  email,
  onChange,
  compact,
  className = '',
}: Props) {
  const { t } = useTranslation();
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);

  // Whether the form currently holds someone taken from the list.
  const picked = people.some(
    (p) => p.email === email && p.firstName === firstName && p.lastName === lastName,
  );
  const matches = people.filter(
    (p) => startsWith(p.firstName, firstName) && startsWith(p.lastName, lastName),
  );
  const open = focused && !dismissed && !picked && matches.length > 0;
  const active = open ? matches[highlighted] : undefined;

  function pick(person: InviteCandidate) {
    onChange({
      firstName: person.firstName,
      lastName: person.lastName,
      email: person.email,
      phone: person.phone ?? '',
    });
    setHighlighted(-1);
  }

  function type(field: 'firstName' | 'lastName', value: string) {
    setDismissed(false);
    setHighlighted(-1);
    // Editing a picked name means someone else: their address must not stay behind in the form.
    onChange({
      ...(picked ? { email: '', phone: '' } : {}),
      ...(picked && field === 'firstName' ? { lastName: '' } : {}),
      [field]: value,
    });
  }

  function highlight(index: number) {
    setHighlighted(index);
    document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: 'nearest' });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setDismissed(false);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const from = highlighted < 0 && step < 0 ? 0 : highlighted;
      highlight((from + step + matches.length) % matches.length);
    } else if (e.key === 'Enter' && active) {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setDismissed(true);
    }
  }

  const fields = [
    { field: 'firstName', value: firstName, label: t('common.firstName') },
    { field: 'lastName', value: lastName, label: t('common.lastName') },
  ] as const;

  return (
    <div className="relative">
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${className}`}>
        {fields.map(({ field, value, label }) => (
          <TextField
            key={field}
            {...(compact ? { placeholder: label, 'aria-label': label } : { label })}
            value={value}
            onChange={(e) => type(field, e.target.value)}
            onFocus={() => {
              setFocused(true);
              setDismissed(false);
              setHighlighted(-1);
            }}
            onClick={() => setDismissed(false)}
            onBlur={() => setFocused(false)}
            onKeyDown={handleKeyDown}
            required
            // The browser's own suggestions would cover the list.
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={active ? `${listId}-${highlighted}` : undefined}
          />
        ))}
      </div>
      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute inset-x-0 top-full z-10 mt-1 max-h-60 overflow-y-auto rounded-lg border border-line-strong bg-surface py-1 shadow-md"
        >
          {matches.map((person, index) => (
            <li
              key={person.userId}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === highlighted}
              // Keeps focus in the field, so the list is still there when the click lands.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setHighlighted(index)}
              onClick={() => pick(person)}
              className={`flex cursor-pointer flex-wrap items-baseline justify-between gap-x-3 px-3 py-2 text-sm ${
                index === highlighted ? 'bg-surface-sunken' : ''
              }`}
            >
              <span className="text-ink">
                <bdi>
                  {person.firstName} {person.lastName}
                </bdi>
              </span>
              <bdi className="text-ink-muted">{person.email}</bdi>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
