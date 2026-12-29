import type { PushTokenFailureDto } from '@meetingpnt/shared';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { apiFetch } from '../api/client';
import { secureStore } from './secureStore';

type FailureReason = PushTokenFailureDto['reason'];

export async function registerForPushNotifications(): Promise<void> {
  if (!Device.isDevice) return; // simulators can't receive real push tokens

  const { status: existingStatus } = await Notifications.getPermissionsAsync();
  let finalStatus = existingStatus;
  if (existingStatus !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync();
    finalStatus = status;
  }
  if (finalStatus !== 'granted') return reportFailure('permission_denied');

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }

  // A standalone build has no dev-server URL to infer the project from, so the EAS project id has
  // to be passed explicitly. It lands in app.json when `eas init` links the project; without it,
  // push is simply unavailable rather than a startup crash.
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  if (!projectId) {
    console.warn('[push] no EAS projectId in app config — skipping push registration');
    return reportFailure('no_project_id');
  }

  let expoPushToken: string;
  try {
    ({ data: expoPushToken } = await Notifications.getExpoPushTokenAsync({ projectId }));
  } catch (err) {
    console.warn('[push] could not get a push token', err);
    return reportFailure('token_error', err);
  }
  await secureStore.setPushToken(expoPushToken);
  await apiFetch<void>('/api/users/push-token', {
    method: 'POST',
    body: { expoPushToken, platform: Platform.OS },
  });
}

/** Tells the server, whose log is the only place anyone would look. */
async function reportFailure(reason: FailureReason, err?: unknown): Promise<void> {
  const body: PushTokenFailureDto = {
    reason,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    ...(err === undefined ? {} : { detail: String(err).slice(0, 300) }),
  };
  await apiFetch<void>('/api/users/push-token/failure', { method: 'POST', body });
}
