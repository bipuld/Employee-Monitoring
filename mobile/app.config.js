// app.json holds the settings. A build for your own office may also talk to a computer on the
// same Wi-Fi without HTTPS (KARYA_LOCAL=1, see eas.json); a build for the stores may not.
module.exports = ({ config }) => ({
  ...config,
  // Each build on GitHub gets a higher number, so a phone accepts it as an update.
  version: process.env.VERSION_CODE ? `1.0.${process.env.VERSION_CODE}` : config.version,
  android: { ...config.android, versionCode: Number(process.env.VERSION_CODE) || 1 },
  plugins: process.env.KARYA_LOCAL ? [...config.plugins, ['expo-build-properties', { android: { usesCleartextTraffic: true } }]] : config.plugins,
});
