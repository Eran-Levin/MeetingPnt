import { Text } from 'react-native';
import { FaceTest } from '../src/features/faceTest/FaceTest';
import { faceTestAvailable } from '../src/features/faceTest/available';
import { useTranslation } from '../src/i18n';
import { useAuthStore } from '../src/store/authStore';
import { Screen, text } from '../src/ui';

/** MPNT-43, step 1: does recognizing faces work well enough outdoors? It marks nobody present. */
export default function FaceTestScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);

  return (
    <Screen title={t('faceTest.title')} account={false}>
      {user && faceTestAvailable ? <FaceTest /> : <Text style={text.body}>{t('faceTest.unavailable')}</Text>}
    </Screen>
  );
}
