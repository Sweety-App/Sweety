const fs = require('node:fs');
const path = require('node:path');
const { AndroidConfig, createRunOncePlugin, withPlugins } = require('expo/config-plugins');

/**
 * Resolves the Firebase-generated OAuth 2.0 Web Client ID (`client_type === 3`) directly from
 * `google-services.json` so native `@react-native-google-signin/google-signin` never requires
 * duplicate `EXPO_PUBLIC_GOOGLE_*` entries inside `.env`.
 *
 * Also configures `@react-native-firebase/app`, `@react-native-firebase/auth`, and
 * `@react-native-google-signin/google-signin` cleanly for Android-first builds
 * (applying iOS plist plugins only once `GoogleService-Info.plist` exists).
 */

function extractWebClientIdFromGoogleServices(
  googleServicesPath,
  expectedPackageName,
) {
  if (!fs.existsSync(googleServicesPath)) {
    throw new Error(
      `[Tweo Firebase] google-services.json not found: ${googleServicesPath}`,
    );
  }

  const raw = JSON.parse(
    fs.readFileSync(googleServicesPath, 'utf8'),
  );

  const clients = Array.isArray(raw?.client) ? raw.client : [];

  const matchingClient = clients.find(
    (client) =>
      client?.client_info?.android_client_info?.package_name ===
      expectedPackageName,
  );

  if (!matchingClient) {
    throw new Error(
      `[Tweo Firebase] No Android client found for package: ${expectedPackageName}`,
    );
  }

  const oauthClients = Array.isArray(matchingClient.oauth_client)
    ? matchingClient.oauth_client
    : [];

  const webClient = oauthClients.find(
    (entry) =>
      Number(entry?.client_type) === 3 &&
      typeof entry?.client_id === 'string' &&
      entry.client_id.trim().endsWith('.apps.googleusercontent.com'),
  );

  if (!webClient) {
    throw new Error(
      '[Tweo Firebase] Web OAuth client (client_type 3) missing from matching Android client.',
    );
  }

  return webClient.client_id.trim();
}


function withTweoFirebaseAuth(config) {
  const projectRoot = config._internal?.projectRoot || '.';
  const googleServicesFile = config.android?.googleServicesFile || './google-services.json';
  const resolvedGoogleServicesPath = path.resolve(projectRoot, googleServicesFile);
  const webClientId = extractWebClientIdFromGoogleServices(
    resolvedGoogleServicesPath,
    config.android?.package,
  );
  const iosPlistPath = path.resolve(projectRoot, './GoogleService-Info.plist');
  const hasIosPlist = fs.existsSync(iosPlistPath);

  let nextConfig = {
    ...config,
    ...(hasIosPlist
      ? {
        ios: {
          ...(config.ios || {}),
          googleServicesFile: './GoogleService-Info.plist',
        },
      }
      : {}),
    extra: {
      ...(config.extra || {}),
      ...(webClientId ? { firebaseGoogleWebClientId: webClientId } : {}),
    },
  };

  if (hasIosPlist) {
    nextConfig = withPlugins(nextConfig, [
      '@react-native-firebase/app',
      '@react-native-firebase/auth',
      '@react-native-google-signin/google-signin',
    ]);
  } else {
    nextConfig = withPlugins(nextConfig, [
      AndroidConfig.GoogleServices.withClassPath,
      AndroidConfig.GoogleServices.withApplyPlugin,
      AndroidConfig.GoogleServices.withGoogleServicesFile,
    ]);
  }

  return nextConfig;
}

module.exports = createRunOncePlugin(withTweoFirebaseAuth, 'with-tweo-firebase-auth', '1.0.0');
