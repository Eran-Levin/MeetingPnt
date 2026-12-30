import { formatDateTime, navigationUrl, type MeetingPoint } from '@meetingpnt/shared';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { useLocale, useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { Button, ButtonRow, Card, space, text } from '../../ui';

interface Props {
  point: MeetingPoint | undefined;
  /** Falls back to explaining why there's nothing to head to yet. */
  plannedCount: number;
  isLeader: boolean;
  /** Members offer to share their ETA from here; leaders edit the stop instead. */
  onOnMyWay?: () => void;
  omwBusy?: boolean;
  onEdit?: () => void;
  message?: string | null;
  /** The event's zone: the stop's time reads on its clock, not the phone's. */
  timeZone?: string | null;
}

/**
 * Where to go now, and nothing else. It leads the screen so a member glancing at their phone
 * mid-walk never has to work out which pin is theirs — the route underneath is context.
 */
export function CurrentPointCard({
  point,
  plannedCount,
  isLeader,
  onOnMyWay,
  omwBusy = false,
  onEdit,
  message,
  timeZone,
}: Props) {
  const { t } = useTranslation();
  const locale = useLocale();
  const navApp = useAuthStore((s) => s.user?.navApp);

  if (!point) {
    return (
      <Card>
        <Text style={text.secondary}>
          {plannedCount > 0 ? t('currentPoint.notStarted') : t('currentPoint.none')}
        </Text>
      </Card>
    );
  }

  return (
    <Card accent>
      <Text style={[styles.label, !point.time && styles.untimed]}>
        {point.label || t('common.meetingPoint')}
      </Text>
      {point.time && (
        <Text style={[text.secondary, styles.time]}>{formatDateTime(point.time, locale, timeZone)}</Text>
      )}

      <ButtonRow>
        <Button label={t('common.directions')} onPress={() => Linking.openURL(navigationUrl(point, navApp ?? 'google_maps'))} grow />
        {isLeader && onEdit && <Button label={t('currentPoint.edit')} onPress={onEdit} variant="secondary" grow />}
        {!isLeader && onOnMyWay && (
          <Button
            label={omwBusy ? t('currentPoint.sharing') : t('currentPoint.onMyWay')}
            onPress={onOnMyWay}
            busy={omwBusy}
            variant="secondary"
            grow
          />
        )}
      </ButtonRow>

      {message && <Text style={[text.secondary, styles.message]}>{message}</Text>}
    </Card>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 18, fontWeight: '600' },
  untimed: { marginBottom: space.md },
  time: { marginTop: space.xs, marginBottom: space.md },
  message: { marginTop: space.sm },
});
