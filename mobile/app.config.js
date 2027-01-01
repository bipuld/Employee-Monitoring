// Extends app.json. ALLOW_HTTP=1 allows plain HTTP for servers on the local network
// (see eas.json). Do not use it for store builds.
const firebase = require('fs').existsSync(`${__dirname}/google-services.json`); // made by the build, see docs/DEPLOY.md
module.exports = ({ config }) => ({
  ...config,
  // CI sets VERSION_CODE, which must increase with every release.
  version: process.env.VERSION_CODE ? `1.0.${process.env.VERSION_CODE}` : config.version,
  // IOS_BUNDLE_ID: the name registered at Apple, where it has to be unique in the world.
  ios: { ...config.ios, buildNumber: process.env.VERSION_CODE || '1', bundleIdentifier: process.env.IOS_BUNDLE_ID || config.ios.bundleIdentifier },
  android: { ...config.android, versionCode: Number(process.env.VERSION_CODE) || 1, ...(firebase && { googleServicesFile: './google-services.json' }) },
  plugins: process.env.ALLOW_HTTP ? [...config.plugins, ['expo-build-properties', { android: { usesCleartextTraffic: true } }]] : config.plugins,
});
