# Sweety Android App (`android-app/`)

Standalone React Native / Expo Router Android application for Sweety. Communicates exclusively with `backend/` over REST HTTP (`EXPO_PUBLIC_API_URL`) and WebSockets (`EXPO_PUBLIC_WS_URL`). Never imports code from `website/` or `backend/`.

## Stack

- **Mobile Framework:** React Native `0.88`, Expo `58`, Expo Router `58` (`app/`)
- **Language:** TypeScript `6.0`
- **State & Networking:** `@tanstack/react-query`, `expo-secure-store`, `firebase`, `expo-auth-session`, Zod
- **UI Icons:** `lucide-react-native`
