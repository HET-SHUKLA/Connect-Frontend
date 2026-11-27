# 02 — Connect-Frontend

Repo: Connect-Frontend · React 19 + Vite 8 + TypeScript, `react-router-dom` 6, `lucide-react`, `mediasoup-client`, `socket.io-client`. The dev server uses `@vitejs/plugin-basic-ssl` (HTTPS is required for `getUserMedia`, WebCrypto and insertable streams on non-localhost hosts, e.g. a phone on the LAN) and **proxies** the services (see Config). The backend contract it consumes is in [04-backend-contract.md](./04-backend-contract.md); E2EE design in [03-e2ee.md](./03-e2ee.md); auth in [05-auth-integration.md](./05-auth-integration.md).

## Routes

| Path | Page | Behaviour |
|---|---|---|
| `/login` | `LoginPage` | First page for anonymous users. Sign in / create account (email + password, min 8 chars). Redirects to the page the user came from after login |
| `/` | `LandingPage` (protected) | Greets the signed-in user, **New Meeting** (`POST /api/rooms`) or **Join with Code** (6-char code, validated by `GET /api/rooms/:id`), sign out |
| `/room/:roomId` | `MeetingPage` (protected) | Phases `lobby → connecting → connected / error`; lobby previews camera/mic; Settings opens `DeviceSelector` (mic, camera, speaker) |
| `*` | redirect to `/` | |

Target additions (not built): verify-email / reset-password pages, room password prompt, chat panel, screen-share button, host controls (mute/remove/end).

## Structure (`src/`)

| Path | Role |
|---|---|
| `pages/LoginPage`, `pages/LandingPage`, `pages/MeetingPage` | Screens. **MeetingPage is a ~600-line monolith** holding the whole join/produce/consume/key-exchange flow |
| `components/ProtectedRoute.tsx` | Redirects anonymous users to `/login` (remembers the target path) |
| `components/ControlBar` | Mic, camera, participants, settings, leave, room-code copy, E2EE badge (only once the worker holds the key) |
| `components/VideoTile`, `LocalVideo` | Remote tile (name, mute/camera state, optional `sinkId` speaker); self-view PiP with audio visualiser |
| `components/ParticipantsPanel`, `Toast`, `DeviceSelector` | People list + **security code**, toasts, device pickers |
| `context/AuthContext.tsx` | `status`, `user`, in-memory `accessToken`, `login/register/logout`; silent refresh on load; dev admin login |
| `context/UserContext.tsx` | Display name (set from the auth user on login) |
| `lib/authApi.ts` | Auth-service client (`X-Client-Type: web`, `credentials: "include"`), dev-login matcher, single-flight refresh |
| `lib/config.ts` | `API_URL`, `SIGNALING_URL`, `AUTH_API_URL` (same-origin by default) |
| `lib/socket.ts` | Singleton Socket.IO client wrapper: `connect`, `on`, `send`, `disconnect` (**must** be called on leave to clear handlers) |
| `lib/mediasoupClient.ts` | mediasoup `Device`, transports, produce/consume, E2EE hooks (`onRtpSender`/`onRtpReceiver`), `waitFor(type, match?)`, mic/camera toggle, `replaceTrack` |
| `lib/crypto.ts` | AES-GCM room key helpers, `keyFingerprint` (security code) |
| `lib/keyExchange.ts` | ECDH P-256 key pair, shared key derivation (AES-GCM 256), room-key wrap/unwrap |
| `public/e2eeWorker.js` | Frame encryption/decryption worker (fail closed; clear header + IV + AES-GCM) |
| `types.ts` | Signaling message types — **manual mirror of Connect-Backend's `src/types.ts`** (see `04-backend-contract.md`) |
| `styles/globals.css` | Design tokens/reset; each component has its own co-located `.css` |

## Join flow (current)

1. Pre-checks: `isE2eeSupported()` (Insertable Streams + `crypto.subtle`) else error page. Generate ECDH key pair.
2. Open Socket.IO → register persistent handlers (`new-producer`, `peer-joined`, `peer-left`, `peer-media-state`, `key-exchange-received`) **and** the `waitFor` promises **before** `join-room` (race-avoidance; keep this ordering).
3. `join-room { roomId, name, publicKey }` → `joined-room { peerId, peers }`.
4. Room key: `peers` empty ⇒ generate; otherwise wait (≤ 15 s) for the first valid `key-exchange-received`. Every holder of the key sends it to each `peer-joined`.
5. `initE2eeWorker(roomKey)` resolves only when the worker acknowledged the key → set the E2EE badge and the security code.
6. `router-rtp-capabilities` → `Device.load` → send + receive transports.
7. `getUserMedia` with fallbacks (audio+video → audio → video → none = listen only) → produce (transform attached before negotiation) → `media-state` → consume existing producers (queued ones flushed). Later `new-producer` events are consumed directly.

## Config

By default no variable is needed: everything is same-origin and the Vite dev proxy (`vite.config.ts`) forwards `/api/v1` → Authentication-Service (`AUTH_PROXY_TARGET`, default `http://localhost:3000`), `/api` and `/socket.io` (WebSocket upgrade) → Connect-Backend (`BACKEND_PROXY_TARGET`, default `http://localhost:8080`). Order matters: `/api/v1` before `/api`. The refresh-token cookie path `/api/v1/auth` must be preserved by the proxy (no rewrite).

| Variable | Purpose |
|---|---|
| `VITE_BACKEND_URL` | Absolute backend origin for separately hosted setups (https) |
| `VITE_AUTH_URL` | Absolute auth-service origin (needs CORS + credentials on the provider, which it lacks today) |
| `VITE_ALLOW_DEV_LOGIN` | `true` keeps the `admin*` login shortcut in a production build (always on in `vite dev`) |
| `BACKEND_PROXY_TARGET`, `AUTH_PROXY_TARGET` | Dev-proxy targets (not exposed to the browser) |

`.env` is gitignored; `.env.example` is committed. Production: serve the build and the APIs behind one HTTPS origin (e.g. Nginx) or set the `VITE_*_URL` variables to https URLs. The old `VITE_BACKEND_HOST` is no longer read.

## Design intent from the report not reflected in code

`useMediasoup()` facade hook (extract from MeetingPage), Axios client with in-memory access token + silent refresh on 401, typed API layer. Prefer extracting the facade hook and an `api/` module over adding more logic to `MeetingPage`.
