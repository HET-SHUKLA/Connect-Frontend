# Connect — Frontend

React single-page app for **Connect**, an end-to-end encrypted (E2EE) video conferencing application. Media is encrypted in the browser before it leaves your device, so the SFU that routes it cannot read it.

Part of the Connect system:

| Repo | Role |
|---|---|
| [Connect-Frontend](https://github.com/HET-SHUKLA/Connect-Frontend) (this repo) | Web client: UI, WebRTC, E2EE |
| [Connect-Backend](https://github.com/HET-SHUKLA/Connect-Backend) | Signaling + mediasoup SFU + TURN credentials |
| [authentication-service](https://github.com/HET-SHUKLA/authentication-service) | Accounts, JWT, sessions (used for login; the SFU does not verify tokens yet) |

## Features

- **Login first**: email + password sign-in / registration against Authentication-Service, silent session refresh, protected routes. For testing, any username containing `admin` whose password equals the username (`admin`/`admin`, `admin2`/`admin2`, …) signs in locally with **no request to the auth service** (dev builds only).
- Create a meeting or join with a 6-character code; share `/room/ABCDEF` links.
- Lobby with camera/microphone preview; in a call: mic/camera/speaker selection (Settings), real participant names, live mute / camera-off indicators, self-view picture-in-picture, join/leave toasts.
- **Encrypted text chat** (same room key as the media; the server relays ciphertext only), with an unread badge.
- Per-room E2EE of audio/video frames (AES-GCM, fail-closed worker) with ECDH-based room-key exchange and a **security code** to verify the key with other participants.
- Works from a phone on the same WiFi (HTTPS dev server + same-origin proxy).

**Not built yet:** room passwords, host controls, screen sharing, Google sign-in, email-verification UI, room-key rotation. See the roadmap in [specs/gap-analysis.md](./specs/gap-analysis.md).

## Tech stack

React 19 · TypeScript · Vite 8 · react-router-dom 6 · mediasoup-client 3 · socket.io-client 4 · Web Crypto API · lucide-react

## Quick start

Prerequisites: Node.js 20+, a running [Connect-Backend](https://github.com/HET-SHUKLA/Connect-Backend) (default `localhost:8080`) and, for real accounts, [Authentication-Service](https://github.com/HET-SHUKLA/authentication-service) (default `localhost:3000`). Without the auth service you can still sign in with the `admin` shortcut.

```bash
git clone https://github.com/HET-SHUKLA/Connect-Frontend.git
cd Connect-Frontend
npm install
npm run dev
```

The dev server runs over HTTPS (self-signed, `@vitejs/plugin-basic-ssl`) and listens on the LAN, because browsers only expose camera/microphone and WebCrypto on secure origins. Accept the certificate warning, then open `https://localhost:5173` (or `https://<your-LAN-IP>:5173` on a phone) in two tabs/devices to test a call. The dev server **proxies** `/api`, `/socket.io` (WebSocket) and `/api/v1` to the backend and auth service, so no URLs need configuring. For phone testing the backend must announce your LAN IP (`ANNOUNCED_IP`) and allow UDP 40000-49151.

Starting all three repos at once is optional and only available if you cloned them side by side with a parent `package.json` runner; this repo works on its own.

## Environment

All variables are optional; see `.env.example`.

| Variable | Description |
|---|---|
| `BACKEND_PROXY_TARGET` | Dev proxy target for `/api` and `/socket.io` (default `http://localhost:8080`) |
| `AUTH_PROXY_TARGET` | Dev proxy target for `/api/v1` (default `http://localhost:3000`) |
| `VITE_BACKEND_URL` | Absolute https backend origin when it is hosted separately from the page |
| `VITE_AUTH_URL` | Absolute https auth-service origin (the service would need CORS with credentials) |
| `VITE_ALLOW_DEV_LOGIN` | `true` keeps the `admin*` login shortcut in a production build |

`VITE_BACKEND_HOST` from older versions is no longer read. `.env` is gitignored; only `.env.example` is committed.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Type-check (`tsc -b`) and build to `dist/` |
| `npm run lint` | ESLint |
| `npm run preview` | Serve the production build |

There is no automated test suite yet.

## Project structure

```
src/
  pages/
    LoginPage/          # First page — sign in / create account
    LandingPage/        # Home — create or join a room (protected)
    MeetingPage/        # Lobby preview + full meeting UI (join/produce/consume flow)
  components/
    ControlBar/         # Mic, camera, participants, settings, leave
    DeviceSelector/     # Microphone / camera / speaker pickers
    ProtectedRoute.tsx  # Redirects anonymous users to /login
    VideoTile/          # Remote participant tile
    LocalVideo/         # Self-view PiP with audio visualiser
    ParticipantsPanel/  # Slide-in participants list + security code
    Toast/              # Join/leave notifications
  context/
    AuthContext.tsx     # Session (in-memory token, silent refresh, dev admin login)
    UserContext.tsx     # Display name across pages
  lib/
    authApi.ts          # Authentication-Service client
    config.ts           # Same-origin API / signaling / auth URLs
    socket.ts           # Socket.IO singleton (connect / on / send / disconnect)
    mediasoupClient.ts  # mediasoup Device, transports, produce/consume, E2EE wiring
    crypto.ts           # AES-GCM helpers, security-code fingerprint
    keyExchange.ts      # ECDH P-256 key pair + room-key wrapping
  styles/globals.css    # Design tokens + reset
  types.ts              # Signaling message types (mirror of Connect-Backend/src/types.ts)
public/
  e2eeWorker.js         # Worker that encrypts/decrypts encoded frames (fail closed)
```

## Routes

| Path | Page |
|---|---|
| `/login` | Sign in / create account (first page for anonymous users) |
| `/` | Landing — create or join (requires login) |
| `/room/:roomId` | Meeting — lobby, then call (requires login) |

Opening a `/room/ABCDEF` link while signed out sends you to `/login` first and back afterwards.

## How E2EE works (short version)

1. Each client generates an ECDH P-256 key pair and sends its public key when joining; the server returns the peers already present.
2. The first participant creates a random AES-GCM-256 room key; every participant holding it wraps it for each newcomer with an ECDH-derived key, relayed opaquely by the server.
3. A worker attached through the Insertable Streams API (before the call is negotiated) encrypts every outgoing encoded frame and decrypts incoming ones; a small clear header is kept so the SFU can still recognise keyframes. With no valid key, frames are dropped, never sent in clear.
4. Compare the **security code** in the People panel with other participants (e.g. read it aloud): identical codes mean nobody swapped the key.

**Current limitations** (tracked in [specs/03-e2ee.md](./specs/03-e2ee.md)): the server relays the public keys (hence the manual security-code check), the room key is not rotated when participants leave, the frame format is custom rather than SFrame, and the signaling server does not yet verify who joins. Browsers without Insertable Streams (or without HTTPS) are refused. Treat this as a work in progress, not an audited E2EE implementation.

## For contributors and AI agents

See [AGENTS.md](./AGENTS.md) for conventions, commands and known gaps. The project is developed spec-first; this repo is self-contained, with specs, ADRs and agent prompts in [specs/](./specs/README.md) and `.github/`.
