# Gap Analysis and Roadmap (Connect-Frontend)

Differences between the project report (target) and this repo's code, plus known defects. Update when a gap closes or a new one appears. Last verified 2026-11-01.

## A. Report vs code

| # | Area | Report says | Code today | Action |
|---|---|---|---|---|
| G1 | Auth UI | Login/register forms, in-memory JWT, session management, protected routes | **Done** for email + password (login/register, in-memory token, silent refresh, protected routes). Missing: Google, verify-email/reset pages, session list, token to backend | FR-AUTH-*; see `05-auth-integration.md` |
| G2 | HTTP client | Axios | `fetch` | Keep `fetch` (no need for Axios) — fix the report wording, or add a thin `api/` module |
| G3 | Realtime client | Socket.IO client | Socket.IO client (`lib/socket.ts`) — done | Rename events to colon style together with the backend |
| G4 | Architecture | `useMediasoup()` facade hook | Logic inline in `MeetingPage` (~600 lines) + `lib/mediasoupClient.ts` | Refactor feature |
| G5 | Chat | In-call chat panel | **Done**: `ChatPanel`, encrypted with the room key; no history for late joiners, not persisted | FR-CHAT-01 |
| G6 | Screen share | UC-08 | Not present | FR-MEDIA-04 |
| G7 | Host controls | Mute/remove/end | Not present | FR-ROOM-04/05 |
| G8 | Room password | Password-protected rooms | Not present | FR-ROOM-02 |
| G9 | Versions | React 18, Vite 5, TS 5 | React 19, Vite 8, TS 6 | Docs only |
| G10 | Testing | Jest + Playwright E2E | No tests, no test script | NFR-QA-01 |
| G11 | Quality gates | ESLint + Prettier + pre-commit hooks | ESLint script only | Add Prettier + hook |
| G12 | Deployment | Static build behind Nginx/TLS in Docker | Manual `scp dist/`; same-origin URLs by default (dev proxy), `VITE_*_URL` for split hosting | Deployment feature (Nginx must proxy `/api`, `/api/v1`, `/socket.io`) |

## B. Known defects

| # | Where | Defect |
|---|---|---|
| D1 | `public/e2eeWorker.js` | **Fixed**: fails closed (drops frames without a key / on error) and keeps the codec header clear |
| D2 | `lib/mediasoupClient.ts` | **Fixed**: the key is acknowledged (`key-ready`) before anything is produced/consumed; transforms attach via `onRtpSender`/`onRtpReceiver` before negotiation |
| D3 | `pages/MeetingPage` | **Fixed**: the E2EE badge appears only after the worker acknowledged the key |
| D4 | `pages/MeetingPage` | **Fixed**: the server decides who is first (`joined-room.peers`); peers push the key on `peer-joined` |
| D5 | `pages/MeetingPage` | **Fixed**: names and mic/camera state travel via `join-room`, `peer-joined`, `media-state` |
| D6 | `lib/socket.ts` | no reconnect/rejoin logic (auto-reconnect deliberately off); only `join-error` exists as a server error message |
| D7 | `pages/*` | **Fixed**: URLs come from `lib/config.ts` (same origin / `VITE_*_URL`) |
| D8 | `src/types.ts` | Manual mirror of backend types; no check that it stays in sync |
| D9 | `types`, handlers | `any` used for socket handler messages, consumers and the `waitFor` plumbing (ESLint reports many `no-explicit-any`) |
| D10 | `pages/MeetingPage` | No reconnect UI if the socket drops mid-call; the user must rejoin |
| D11 | `LandingPage`, `LocalVideo` | Pre-existing ESLint findings (`set-state-in-effect`, `no-empty`) |

## C. Suggested roadmap (each becomes a feature spec)

1. **001 E2EE hardening** — key rotation on membership change, authenticated public keys (E1, E4 in `03-e2ee.md`). Fail-closed and header-preserving frames are done.
2. **002 Auth** — send the access token to Connect-Backend, Google sign-in, verify-email/reset pages (G1) — depends on backend ADR-0004.
3. **003 Meeting refactor** — `useMediasoup` hook, `api/` module, remove `any` (G4, D9).
4. **004 Connection robustness** — configurable scheme, timeouts, reconnect (D6, D7).
5. **005 Host controls + room password UI** (G7, G8) — needs backend support.
6. **006 Chat** and **007 Screen share** (G5, G6).
7. **008 Tests** — component tests + Playwright journeys (G10).
8. **009 Deployment** — Dockerfile + Nginx, env-driven URLs (G12).
