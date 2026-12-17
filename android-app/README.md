# Sweety Android App (`android-app/`)

Standalone React Native / Expo Router Android application for Sweety. Communicates exclusively with `backend/` over REST HTTP (`EXPO_PUBLIC_API_URL`) and WebSockets (`EXPO_PUBLIC_WS_URL`). Never imports code from `website/` or `backend/`.

## Stack

- **Mobile Framework:** React Native `0.88`, Expo `58`, Expo Router `58` (`app/`)
- **Language:** TypeScript `6.0`
- **State & Networking:** `@tanstack/react-query`, `expo-secure-store`, `firebase`, `expo-auth-session`, Zod
- **UI Icons:** `lucide-react-native`

## Installation

```powershell
cd android-app
pnpm install
```

_(Compatible with `npm install`; contains zero workspace dependencies.)_

## Environment Configuration

Copy `.env.example` to `.env`:

```powershell
Copy-Item .env.example .env
```

- `EXPO_PUBLIC_API_URL` — `http://10.0.2.2:4000` for Android Emulator, or your PC's LAN IP (`http://192.168.x.x:4000`) for a physical phone
- `EXPO_PUBLIC_WS_URL` — `ws://10.0.2.2:4000/ws`
- `EXPO_PUBLIC_LIVEKIT_URL` — `ws://10.0.2.2:7880`

## Development, Testing & Production Builds

| Command                             | Purpose                                                                    |
| :---------------------------------- | :------------------------------------------------------------------------- |
| `pnpm start`                        | Start Expo Metro bundler                                                   |
| `pnpm dev` / `pnpm android`         | Launch Expo Android app in running emulator/device                         |
| `pnpm android:dev`                  | Build native Android project (`expo run:android`) via JDK 17 + Android SDK |
| `pnpm build:android-bundle`         | Verify Android JS/Hermes bundle export (`expo export --platform android`)  |
| `pnpm typecheck`                    | Run `tsc --noEmit`                                                         |
| `pnpm lint`                         | Run ESLint                                                                 |
| `pnpm format` / `pnpm format:check` | Format or verify formatting with Prettier                                  |
| `pnpm test`                         | Run Vitest screen inventory and client API tests                           |

## Deployment

1. Configure production `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_WS_URL`, and `EXPO_PUBLIC_LIVEKIT_URL`.
2. Build Android AAB/APK with EAS Build or local Gradle (`pnpm android:dev` / `./gradlew assembleRelease`).
