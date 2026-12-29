import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { authApi } from '../src/api/authApi';
import { ApiError } from '../src/api/client';
import { useTranslation } from '../src/i18n';
import { secureStore } from '../src/services/secureStore';
import { establishSession, endSession } from '../src/services/session';
import { useAuthStore } from '../src/store/authStore';
import { Button, space, text } from '../src/ui';

export default function Index() {
  const { t } = useTranslation();
  const [state, setState] = useState<'checking' | 'unreachable' | 'ready'>('checking');
  const status = useAuthStore((s) => s.status);

  const check = useCallback(async () => {
    setState('checking');
    try {
      const storedRefreshToken = await secureStore.getRefreshToken();
      if (storedRefreshToken) await establishSession(await authApi.refresh(storedRefreshToken));
      else await endSession();
      setState('ready');
    } catch (err) {
      // Only the server saying no ends a session. No signal on a trail must not sign anyone out.
      if (err instanceof ApiError && err.status === 401) {
        await endSession();
        setState('ready');
      } else {
        setState('unreachable');
      }
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  if (state === 'checking') {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (state === 'unreachable') {
    return (
      <View style={styles.center}>
        <Text style={[text.body, styles.message]}>{t('common.cantConnect')}</Text>
        <Button label={t('common.tryAgain')} onPress={check} />
      </View>
    );
  }

  return <Redirect href={status === 'authenticated' ? '/(tabs)/activities' : '/(auth)/login'} />;
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.lg },
  message: { textAlign: 'center' },
});
