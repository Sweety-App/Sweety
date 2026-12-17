const fs = require('node:fs');
const path = require('node:path');
const { AndroidConfig, createRunOncePlugin, withPlugins } = require('expo/config-plugins');

/**
 * Resolves the Firebase-generated OAuth 2.0 Web Client ID (`client_type === 3`) directly from
 * `google-services.json` so native `@react-native-google-signin/google-signin` never requires
 * duplicate `EXPO_PUBLIC_GOOGLE_*` entries inside `.env`.
 *
 * Also configures `@react-native-firebase/app`, `@react-native-firebase/auth`,
 * `@react-native-google-signin/google-signin`, and `react-native-fbsdk-next` cleanly for
 * Android-first builds (applying iOS plist plugins only once `GoogleService-Info.plist` exists).
 */
function extractWebClientIdFromGoogleServices(googleServicesPath) {
  if (!fs.existsSync(googleServicesPath)) {
    return null;
  }

  try {
    const raw = JSON.parse(fs.readFileSync(googleServicesPath, 'utf8'));
    const clients = Array.isArray(raw?.client) ? raw.client : [];
    for (const client of clients) {
      const oauthClients = Array.isArray(client?.oauth_client) ? client.oauth_client : [];
      const webClient = oauthClients.find(
        (entry) => Number(entry?.client_type) === 3 && typeof entry?.client_id === 'string',
      );
      if (webClient?.client_id) {
        return String(webClient.client_id).trim();
      }
    }
  } catch {
    return null;
  }

  return null;
}

function withSweetyFirebaseAuth(config) {
  const projectRoot = config._internal?.projectRoot || '.';
  const googleServicesFile = config.android?.googleServicesFile || './google-services.json';
  const resolvedGoogleServicesPath = path.resolve(projectRoot, googleServicesFile);
  const webClientId = extractWebClientIdFromGoogleServices(resolvedGoogleServicesPath);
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

  const fbAppId = String(nextConfig.extra?.facebook?.appID || '').trim();
  const fbClientToken = String(nextConfig.extra?.facebook?.clientToken || '').trim();

  if (fbAppId && fbClientToken) {
    const withFacebook = require('react-native-fbsdk-next/app.plugin.js');
    nextConfig = withFacebook(nextConfig, {
      appID: fbAppId,
      clientToken: fbClientToken,
      displayName: nextConfig.name || 'Sweety',
      scheme: `fb${fbAppId}`,
      advertiserIDCollectionEnabled: false,
      autoLogAppEventsEnabled: false,
      isAutoInitEnabled: true,
    });
  }

  return nextConfig;
}

module.exports = createRunOncePlugin(withSweetyFirebaseAuth, 'with-sweety-firebase-auth', '1.0.0');
