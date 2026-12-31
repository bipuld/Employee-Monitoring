// Extends app.json. ALLOW_HTTP=1 allows plain HTTP for servers on the local network
// (see eas.json). Do not use it for store builds.
module.exports = ({ config }) => ({
  ...config,
  // CI sets VERSION_CODE, which must increase with every release.
  version: process.env.VERSION_CODE ? `1.0.${process.env.VERSION_CODE}` : config.version,
  android: { ...config.android, versionCode: Number(process.env.VERSION_CODE) || 1 },
  plugins: process.env.ALLOW_HTTP ? [...config.plugins, ['expo-build-properties', { android: { usesCleartextTraffic: true } }]] : config.plugins,
});
