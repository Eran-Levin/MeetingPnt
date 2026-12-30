const { withGradleProperties } = require('expo/config-plugins');

/**
 * Builds for real phones only. Face recognition brings a large library once per processor type, and
 * the two Intel ones exist for emulators: leaving them out takes about 100 MB off the APK.
 */
module.exports = function withPhoneArchitectures(config) {
  return withGradleProperties(config, (gradle) => {
    const key = 'reactNativeArchitectures';
    gradle.modResults = gradle.modResults.filter((p) => !(p.type === 'property' && p.key === key));
    gradle.modResults.push({ type: 'property', key, value: 'armeabi-v7a,arm64-v8a' });
    return gradle;
  });
};
