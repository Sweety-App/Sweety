# Tweo Android App (`android-app/`)

Standalone React Native / Expo Router Android application for Tweo. Communicates exclusively with `backend/` over REST HTTP (`EXPO_PUBLIC_API_URL`) and WebSockets (`EXPO_PUBLIC_WS_URL`). Never imports code from `website/` or `backend/`.

## Stack

- **Mobile Framework:** React Native `0.88`, Expo `58`, Expo Router `58` (`app/`)
- **Language:** TypeScript `6.0`
- **State & Networking:** `@tanstack/react-query`, `expo-secure-store`, `@react-native-firebase/app`, `@react-native-firebase/auth`, `@react-native-google-signin/google-signin`, Zod
- **UI Icons:** `lucide-react-native`

## Authentication Scope
- Supported via Firebase Authentication: Email/Password (with verification link) and Google Sign-In.
- **Facebook Login:** `Status: Deferred — Not included in current MVP.`
