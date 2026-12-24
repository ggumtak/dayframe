const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

// Android 14+ samples frees with GWP-ASan, whose stack walk can run off the fiber stacks of Hermes and crash the app.
module.exports = config => withAndroidManifest(config, result => {
  AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults).$['android:gwpAsanMode'] = 'never';
  return result;
});
