const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const repoRoot = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);

// The app reuses the backend's quick-entry parser and the shared wire types from the repo root.
config.watchFolders = [path.join(repoRoot, 'packages/shared'), path.join(repoRoot, 'supabase/functions/api')];

// Those files live outside this package, so pin their one runtime dependency to this app's copy.
const pinned = new Set(['@js-temporal/polyfill']);
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (pinned.has(moduleName)) {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(__dirname, 'package.json') }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

// Libraries load their inner modules on first use, as in every plain React Native app (Expo turns it off): about a
// quarter fewer modules run before the first list. The app's own files keep running in import order, because some
// register handlers and defaults just by being imported.
const inLibrary = /[\\/]node_modules[\\/]/;
const appFiles = new Proxy({}, { has: (_, file) => !inLibrary.test(String(file)) });
config.transformer.getTransformOptions = async () => ({
  transform: { experimentalImportSupport: true, inlineRequires: { blockList: appFiles } },
});

module.exports = config;
