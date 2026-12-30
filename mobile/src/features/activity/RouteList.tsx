import type { MeetingPoint } from '@meetingpnt/shared';
import { formatDateTime, joinDot, navigationUrl } from '@meetingpnt/shared';
import { Linking, Text } from 'react-native';
import { useLocale, useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { Row, Section, StepMarker, color, text } from '../../ui';

/**
 * The whole itinerary, for anyone on the activity — the route isn't secret, and knowing the shape
 * of the day is useful. Three states so a glance answers "where am I going" without reading:
 * stops already behind us fade, the current one is picked out, the rest read as plan.
 */
export function RouteList({
  points,
  currentPointId,
  timeZone,
}: {
  points: MeetingPoint[];
  currentPointId: string | null;
  /** The event's zone: stop times read on its clock, not the phone's. */
  timeZone?: string | null;
}) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navApp = useAuthStore((s) => s.user?.navApp);

  if (points.length <= 1) return null;

  return (
    <Section label={t('route.title')}>
      {points.map((point, index) => {
        const isCurrent = point.id === currentPointId;
        const visited = point.arrivedAt !== null && !isCurrent;
        return (
          <Row
            key={point.id}
            title={point.label || t('common.meetingPoint')}
            subtitle={joinDot([
              point.time && formatDateTime(point.time, locale, timeZone),
              isCurrent ? t('route.headingHere') : visited ? t('route.done') : null,
            ])}
            leading={<StepMarker label={String(index + 1)} active={isCurrent} />}
            trailing={
              <Text style={[text.secondary, { color: color.accentText }]}>
                {t('common.directions')}
              </Text>
            }
            onPress={() => Linking.openURL(navigationUrl(point, navApp ?? 'google_maps'))}
            active={isCurrent}
            done={visited}
            last={index === points.length - 1}
          />
        );
      })}
    </Section>
  );
}
