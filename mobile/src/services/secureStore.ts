import * as SecureStore from 'expo-secure-store';

const REFRESH_TOKEN_KEY = 'meetingpnt.refreshToken';
const PUSH_TOKEN_KEY = 'meetingpnt.pushToken';

export const secureStore = {
  getRefreshToken: () => SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
  setRefreshToken: (token: string) => SecureStore.setItemAsync(REFRESH_TOKEN_KEY, token),
  clearRefreshToken: () => SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
  /** The token this phone last registered for notifications, needed again to sign it out. */
  getPushToken: () => SecureStore.getItemAsync(PUSH_TOKEN_KEY),
  setPushToken: (token: string) => SecureStore.setItemAsync(PUSH_TOKEN_KEY, token),
};
