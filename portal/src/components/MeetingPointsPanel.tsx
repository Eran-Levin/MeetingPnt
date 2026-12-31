import type { MeetingPoint } from '@meetingpnt/shared';
import { SocketEvents } from '@meetingpnt/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { meetingPointsApi } from '../api/meetingPointsApi.js';
import { formatDateTime, isolate } from '@meetingpnt/shared';
import { dateInput, inputToInstant, timeInput } from '../lib/zonedInput.js';
import { apiErrorMessage, useLocale, useTranslation } from '../i18n/index.js';
import { getSocket } from '../lib/socket.js';
import { Button } from './ui/Button.js';
import { Card } from './ui/Card.js';

interface Props {
  activityId: string;
  currentMeetingPointId: string | null;
  /** One place, no route: the panel becomes a single meeting point with nothing to add to. */
  singleLocation: boolean;
  /** When a timed event starts, which the first stop defaults to; null for an all-day one. */
  startAt: string | null;
  /** The event's zone: stop times are read and written on its clock, not the browser's. */
  timeZone: string | null;
}

/** Converts an ISO instant to the value a datetime-local input expects (the zone's clock, no zone). */
function toLocalInputValue(iso: string, timeZone: string | null): string {
  return `${dateInput(iso, timeZone)}T${timeInput(iso, timeZone)}`;
}

/** The instant a datetime-local value means on the zone's clock. */
function fromLocalInputValue(value: string, timeZone: string | null): Date {
  const [date = '', time = ''] = value.split('T');
  return inputToInstant(date, time, timeZone);
}

const fieldClass =
  'rounded-lg border border-line-strong px-3 py-2 text-sm focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent';

/**
 * The leader plans the route here, in the order the group will walk it. During the event they
 * work down this list from their phone; stops they've reached are marked, and the plan can still
 * be edited ahead of the group.
 */
export function MeetingPointsPanel({
  activityId,
  currentMeetingPointId,
  singleLocation,
  startAt,
  timeZone,
}: Props) {
  const { t } = useTranslation();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [googleMapsUrl, setGoogleMapsUrl] = useState('');
  const [time, setTime] = useState('');
  /** null = not editing, 'new' = adding a stop, otherwise the id of the stop being changed. */
  const [editing, setEditing] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const meetingPointsQuery = useQuery({
    queryKey: ['activities', activityId, 'meeting-points'],
    queryFn: () => meetingPointsApi.list(activityId),
  });

  const meetingPoints = meetingPointsQuery.data?.meetingPoints ?? [];

  // The leader moves the group from their phone; keep the plan in step as they do.
  useEffect(() => {
    const socket = getSocket();
    socket.connect();
    socket.emit('activity:join', activityId);

    function onMeetingPointCreated() {
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'meeting-points'] });
      queryClient.invalidateQueries({ queryKey: ['activities', activityId] });
    }

    socket.on(SocketEvents.MeetingPointCreated, onMeetingPointCreated);
    return () => {
      socket.off(SocketEvents.MeetingPointCreated, onMeetingPointCreated);
      socket.disconnect();
    };
  }, [activityId, queryClient]);

  function startAdding() {
    setLabel('');
    setGoogleMapsUrl('');
    // Everyone gathers at the first stop, so it starts out at the event's start.
    setTime(meetingPoints.length === 0 && startAt ? toLocalInputValue(startAt, timeZone) : '');
    setFormError(null);
    setEditing('new');
  }

  function startEditing(point: MeetingPoint) {
    setLabel(point.label ?? '');
    setGoogleMapsUrl(point.googleMapsUrl);
    setTime(point.time ? toLocalInputValue(point.time, timeZone) : '');
    setFormError(null);
    setEditing(point.id);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const dto = {
        label: label || undefined,
        googleMapsUrl,
        time: time ? fromLocalInputValue(time, timeZone).toISOString() : null,
      };
      if (editing === 'new') await meetingPointsApi.create(activityId, dto);
      else if (editing) await meetingPointsApi.update(editing, dto);

      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'meeting-points'] });
    } catch (err) {
      setFormError(
        apiErrorMessage(err, t('meetingPoints.coordsFailed')),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(point: MeetingPoint) {
    const confirmed = window.confirm(
      t('meetingPoints.confirmRemove', {
        name: isolate(point.label || t('meetingPoints.thisStop')),
      }),
    );
    if (!confirmed) return;
    setListError(null);
    try {
      await meetingPointsApi.remove(point.id);
      queryClient.invalidateQueries({ queryKey: ['activities', activityId, 'meeting-points'] });
    } catch (err) {
      setListError(apiErrorMessage(err, t('meetingPoints.removeFailed')));
    }
  }

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-ink">
          {singleLocation ? t('common.meetingPoint') : t('meetingPoints.itinerary')}
        </h2>
        {/* A single-location event has one place and no route, so once it's set there is nothing
            to add. Everything else can gain a stop at any time. */}
        {editing === null && !(singleLocation && meetingPoints.length > 0) && (
          <Button variant="secondary" size="sm" onClick={startAdding}>
            {singleLocation || meetingPoints.length === 0
              ? t('meetingPoints.addPoint')
              : t('meetingPoints.addStop')}
          </Button>
        )}
      </div>
      <p className="mt-1 text-sm text-ink-secondary">
        {singleLocation ? t('meetingPoints.descSingle') : t('meetingPoints.descRoute')}
      </p>

      {listError && (
        <p className="mt-2 rounded-md bg-tone-danger-bg px-3 py-2 text-sm text-tone-danger-fg">{listError}</p>
      )}

      {meetingPoints.length > 0 && (
        <Card className="mt-3 divide-y divide-line p-0">
          {meetingPoints.map((point, index) => {
            const isCurrent = point.id === currentMeetingPointId;
            const reached = point.arrivedAt !== null;
            return (
              <div key={point.id}>
                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span className="flex items-center gap-2 text-sm">
                    {/* The number is a position in a route. With one place there's no route, so
                        it would only ever say "1". */}
                    {!singleLocation && (
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          isCurrent
                            ? 'bg-accent text-white'
                            : reached
                              ? 'bg-surface-raised text-ink-secondary'
                              : 'bg-surface text-ink-muted ring-1 ring-line-strong'
                        }`}
                      >
                        {index + 1}
                      </span>
                    )}
                    <span>
                      <span className="text-ink">{point.label || t('common.meetingPoint')}</span>{' '}
                      <span className="text-ink-muted">
                        {point.time && formatDateTime(point.time, locale, timeZone)}
                      </span>
                      {isCurrent && (
                        <span className="ms-2 rounded-full bg-tone-accent-bg px-2 py-0.5 text-xs font-medium text-tone-accent-fg">
                          {t('meetingPoints.groupIsHere')}
                        </span>
                      )}
                      {reached && !isCurrent && (
                        <span className="ms-2 text-xs text-ink-muted">{t('meetingPoints.visited')}</span>
                      )}
                    </span>
                  </span>
                  <span className="flex items-center gap-3">
                    <a
                      href={point.googleMapsUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-medium text-accent-text hover:underline"
                    >
                      {t('meetingPoints.openInMaps')}
                    </a>
                    {editing === null && (
                      <Button variant="secondary" size="sm" onClick={() => startEditing(point)}>
                        {t('meetingPoints.change')}
                      </Button>
                    )}
                    {/* A visited stop is part of the record of where the group went. */}
                    {editing === null && !reached && (
                      <Button variant="ghost" size="sm" onClick={() => handleRemove(point)}>
                        {t('meetingPoints.remove')}
                      </Button>
                    )}
                  </span>
                </div>
                {editing === point.id && (
                  <MeetingPointForm
                    label={label}
                    setLabel={setLabel}
                    googleMapsUrl={googleMapsUrl}
                    setGoogleMapsUrl={setGoogleMapsUrl}
                    time={time}
                    setTime={setTime}
                    timeRequired={index === 0}
                    submitting={submitting}
                    submitLabel={t('common.save')}
                    error={formError}
                    onSubmit={handleSubmit}
                    onCancel={() => setEditing(null)}
                  />
                )}
              </div>
            );
          })}
        </Card>
      )}

      {meetingPoints.length === 0 && editing === null && (
        <Card className="mt-3">
          <p className="text-sm text-ink-muted">
            {singleLocation ? t('meetingPoints.emptySingle') : t('meetingPoints.emptyRoute')}
          </p>
        </Card>
      )}

      {editing === 'new' && (
        <Card className="mt-3">
          <MeetingPointForm
            label={label}
            setLabel={setLabel}
            googleMapsUrl={googleMapsUrl}
            setGoogleMapsUrl={setGoogleMapsUrl}
            time={time}
            setTime={setTime}
            timeRequired={meetingPoints.length === 0}
            submitting={submitting}
            submitLabel={
              singleLocation || meetingPoints.length === 0
                ? t('meetingPoints.addPoint')
                : t('meetingPoints.addStop')
            }
            error={formError}
            onSubmit={handleSubmit}
            onCancel={() => setEditing(null)}
          />
        </Card>
      )}
    </section>
  );
}

interface FormProps {
  label: string;
  setLabel: (v: string) => void;
  googleMapsUrl: string;
  setGoogleMapsUrl: (v: string) => void;
  time: string;
  setTime: (v: string) => void;
  /** Only the first stop has to have a time. */
  timeRequired: boolean;
  submitting: boolean;
  submitLabel: string;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}

/**
 * Stacked rather than one wrapping row: the itinerary now sits in a column beside the replies,
 * and three inputs side by side in that width left the Maps URL — the long one — narrowest.
 */
function MeetingPointForm(props: FormProps) {
  const { t } = useTranslation();

  return (
    <div className="bg-surface-sunken px-4 py-3">
      <form onSubmit={props.onSubmit} className="flex flex-col gap-2">
        <input
          placeholder={t('meetingPointEditor.labelOptional')}
          value={props.label}
          onChange={(e) => props.setLabel(e.target.value)}
          className={fieldClass}
        />
        <input
          placeholder={t('meetingPointEditor.mapsUrl')}
          value={props.googleMapsUrl}
          onChange={(e) => props.setGoogleMapsUrl(e.target.value)}
          required
          className={fieldClass}
        />
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-1 flex-col gap-1 text-xs text-ink-secondary">
            {props.timeRequired ? t('meetingPointEditor.time') : t('meetingPointEditor.timeOptional')}
            <input
              type="datetime-local"
              value={props.time}
              onChange={(e) => props.setTime(e.target.value)}
              required={props.timeRequired}
              className={fieldClass}
            />
          </label>
          <Button type="submit" disabled={props.submitting} size="sm">
            {props.submitting ? t('common.saving') : props.submitLabel}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
      {props.error && <p className="mt-2 text-sm text-tone-danger-fg">{props.error}</p>}
    </div>
  );
}
