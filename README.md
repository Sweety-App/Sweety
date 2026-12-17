# Sweety — Social Voice & Community Platform

Original Android-first social voice platform featuring live audio rooms, real-time chat, friendships, and virtual demo gifting, organized into **three completely independent applications** communicating strictly through documented HTTP and WebSocket APIs.

## Three-Application Architecture

```text
android-app/  ──(HTTPS /api/v1/* + WS /ws + LiveKit)──▶  backend/  ──(pg driver)──▶ PostgreSQL 16/17
website/      ──(HTTPS /api/v1/* + WS /ws)───────────▶  backend/  ──(S3 / Local)──▶ Object Storage
```

There is **no monorepo workspace**, **no `packages/` directory**, and **no shared runtime source code** across applications.

## Repository Structure

```text
├── android-app/      # Independent React Native + Expo Router Android application (Sweety)
├── website/          # Independent Next.js App Router web console / admin dashboard (Sweety Admin)
├── backend/          # Independent Node.js + Fastify API server & PostgreSQL database layer
└── README.md         # Platform architecture overview and entry guide
```

## Independent Applications & Hosting

| Application | Purpose | Hosting Target | Guide |
| :--- | :--- | :--- | :--- |
| **`android-app/`** | Sweety Android social voice mobile app (`com.sweetyvoice.app`, Expo Router, LiveKit) | Android APK / AAB (EAS Build or Gradle) | [android-app/README.md](file:///f:/Achat/android-app/README.md) |
| **`website/`** | Sweety Admin Web Console (Next.js App Router, Moderation & Operations) | Vercel / Node Server / Container | [website/README.md](file:///f:/Achat/website/README.md) |
| **`backend/`** | Fastify HTTP API (`sweety-backend`), WebSockets, PostgreSQL (`pg`) & LiveKit coordination | Render / Cloud Run / VM + PostgreSQL | [backend/README.md](file:///f:/Achat/backend/README.md) |