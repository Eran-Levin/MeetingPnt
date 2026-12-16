import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { authApi } from '../../src/api/authApi';
import { apiErrorMessage, useTranslation } from '../../src/i18n';
import { AuthLayout } from '../../src/features/auth/AuthLayout';
import { Button, TextField, space } from '../../src/ui';

/**
 * Asking for a reset link. Choosing the new password happens on the web page the email opens —
 * the web plans, and a password is set once.
 */
export default function ForgotPasswordScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit() {
    setError(null);
    setSubmitting(true);
    try {
      await authApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(apiErrorMessage(err, t('common.somethingWentWrong')));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title={sent ? t('passwordReset.sentTitle') : t('passwordReset.forgotTitle')}
      subtitle={sent ? t('passwordReset.sentBody') : t('passwordReset.forgotBody')}
      error={error}
    >
      {!sent && (
        <>
          <TextField
            label={t('common.email')}
            placeholder="you@example.com"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            value={email}
            onChangeText={setEmail}
          />
          <Button
            label={submitting ? t('passwordReset.sending') : t('passwordReset.send')}
            onPress={handleSubmit}
            busy={submitting}
            style={styles.submit}
          />
        </>
      )}
      <Button
        label={t('passwordReset.backToLogin')}
        variant="quiet"
        onPress={() => router.replace('/(auth)/login')}
      />
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  submit: { marginTop: space.sm },
});
