# NEXUS

NEXUS is a map-first social app for finding people, events, and marketplace listings nearby. Pan to a neighborhood and open a pin to send a wave, RSVP to an event, or make an offer on a listing. The initial focus is Varna, Bulgaria.

**Experiences** filters the map to events. **Opportunities** shows local listings. Switching between them keeps the same map area in view. **Connections** brings together waves, friend requests, and one-to-one or group chats. **Identity** holds your profile, verification, and privacy settings.

People appear at approximate locations on the discovery map. The backend stores ordinary discovery positions at the center of an H3 cell. Sharing a more precise live location is a separate, time-limited action in a one-to-one chat.

## Availability

NEXUS is in early-access development. The last documented Google Play closed Alpha baseline is Android version **1.0.1 (build 13)**, verified on December 4, 2026 and recorded in [PR #1242](https://github.com/ValentinGanchevA1/general/pull/1242). An owner-provided Play Console screenshot dated December 10, 2026 shows a published closed test and the minimum 12 opted-in testers milestone complete. At that screenshot checkpoint, the continuous 14-day requirement was pending and the production-access application was disabled. Current eligibility has not been independently reverified. Public production release readiness is not yet approved (STG-05 BLOCKED). See the [current project status](docs/STATUS_CURRENT.md) for release evidence, testing progress and open gates.

## Try the map in a browser

The local preview opens with sample activity around Varna. You can pan, zoom, and switch between events and listings without an account. Sign in against a running backend to use live discovery and your own conversations.

From a fresh checkout, use Node.js 22.13 or later (see the root `engines` declaration) and the repository-pinned pnpm 11.1.3. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -p web/tsconfig.json
node web/build.mjs
node web/serve.mjs
```

Open [the local map](http://127.0.0.1:4174). Try **Experiences**, then **Opportunities** in the same neighborhood. For map provider configuration and browser authentication, see the [web client guide](web/README.md).

## Run the local backend

With workspace dependencies installed, create a root `.env` from [.env.example](.env.example). Set a local `JWT_SECRET` of at least 32 characters and check that `DATABASE_URL` points to your local Compose database before running migrations. Docker Compose starts PostgreSQL with PostGIS and H3 support, plus Redis.

```sh
docker compose up -d --wait
pnpm --filter @g88/shared build
pnpm --filter @g88/backend migration:run
pnpm --filter @g88/backend dev
```

Keep the backend running. Open [the health endpoint](http://127.0.0.1:3001/health) and look for `"status":"ok"` to confirm that the API process is responding. REST routes use `/api/v1` and Socket.IO uses the `/realtime` namespace.

## Run Android locally

Install the Android SDK and platform-tools, configure your JDK, and make sure `adb` is on your `PATH`. Start an Android emulator or connect a phone with USB debugging enabled and accept the debugging prompt. Run `adb devices` and confirm your target is listed as `device`.

Once the backend health check passes, leave the backend running. Open a separate terminal at the repository root and run the Android command below.

```sh
pnpm --filter @g88/mobile android
```

With `API_HOST` unset, the emulator uses `http://10.0.2.2:3001/api/v1` for the local REST API. For a USB-connected phone, set `API_HOST=localhost` in `apps/mobile/.env` and run `adb reverse tcp:3001 tcp:3001`. For a phone on Wi-Fi, set `API_HOST` to your computer's reachable LAN IP. See the [mobile environment example](apps/mobile/.env.example) for details.

## Repository layout

| Workspace | Purpose | Local entry point |
| --- | --- | --- |
| [Mobile](apps/mobile) | React Native and Redux Toolkit app for Android and iOS | Start Metro with `pnpm --filter @g88/mobile start`. In another terminal, run `pnpm --filter @g88/mobile android` or `pnpm --filter @g88/mobile ios` with the native toolchain configured. |
| [Web](web) | TypeScript browser client for map discovery and messaging | Follow the [local preview steps](#try-the-map-in-a-browser). |
| [Admin](apps/admin) | React and Vite queue for reviewing identity submissions | Run `pnpm --filter @g88/admin dev` and open [the local admin app](http://127.0.0.1:5173). |
| [Backend](apps/backend) | NestJS REST API and Socket.IO gateway | Follow the [backend setup](#run-the-local-backend). |
| [Shared](packages/shared) | TypeScript API types, socket events, and geospatial helpers | Import shared contracts from `@g88/shared`. |

For local mobile development, the Android emulator reaches the backend at `10.0.2.2` and the iOS simulator uses `localhost`. Physical devices need a reachable host. See the [mobile environment example](apps/mobile/.env.example) for Wi-Fi and USB setup.

## Project references

For current release evidence, use the [live status](docs/STATUS_CURRENT.md), [Release First critical path](docs/qa/NEXUS_STABLE_GOOGLE_PLAY_RELEASE_PLAN_2026-12-09.md), [Play release gate](docs/qa/NEXUS_PLAY_RELEASE_GATE_2026-12-03.md) and [staging isolation gate](docs/staging-v8-isolation.md). The historical [status log](STATUS.md) is not deployment guidance. A local demo or passing build is not production sign-off.

- [Product](PRODUCT.md) and [navigation](docs/IA_NAVIGATION.md) explain the intended experience.
- [Architecture](ARCHITECTURE.md) and [specification](SPECIFICATION.md) describe the system and feature contracts.
- [Engineering status](docs/STATUS_CURRENT.md), [roadmap](ROADMAP.md), and [Android release readiness](docs/RELEASE_READINESS_V1.md) track implementation and release checks.
- [Contributor guidance](AGENTS.md) covers repository conventions. NEXUS is the public name. Workspace packages use `@g88/*` and the Android application ID is `com.g88`.

## Privacy and license

[Public privacy policy](https://g88-legal.onrender.com/privacy) · [Terms of Service](https://g88-legal.onrender.com/terms/) · [Copyright and proprietary software notice](NOTICE.md)

Copyright © 2026 Valentin Ganchev. All rights reserved. Third-party components retain their respective licenses.
