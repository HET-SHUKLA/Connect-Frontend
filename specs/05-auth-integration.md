# 05 — Auth Integration (consumer side)

Authentication-Service is a separate repo you may not have; this file is the **consumer-side contract** for what the frontend does. The provider's spec is `specs/02-auth-service.md` in that repo. Status: **Implemented for email + password** (login, register, silent refresh, logout, protected routes); Google sign-in, email-verification UI, password reset and sending the JWT to Connect-Backend are not built. Verified against the running service on 2026-11-01.

## Provider API (base `/api/v1`, default dev port 3000)

| Method | Path | Notes |
|---|---|---|
| POST | `/auth/register` | `{ email, password }` (password ≥ 8). **Requires header `X-Client-Type: web`**; envelope `{ status, success, message, data }` (errors: `{ status, success: false, error }`); sends a verification email |
| POST | `/auth/login` | Same header; `data` = `{ id, accessToken }`; the refresh token arrives as an HttpOnly cookie `refreshToken` (path `/api/v1/auth`, `SameSite=Lax`, `Secure` in prod) |
| POST | `/auth/google` | Body carries a Google ID token (not wired in the UI) |
| POST | `/auth/refresh` | Cookie-based, header `X-Client-Type: web`, **no JSON content-type without a body**; returns a new access token and rotates the cookie (single-use) |
| GET | `/auth/me` | `Authorization: Bearer <accessToken>`; `{ id, email, isEmailVerified }` |
| GET | `/auth/verify/:item/:token` | Email verification link target |
| DELETE | `/auth/logout`, `/auth/logout/all`, `/auth/logout/:sessionId` | Revoke sessions |

Rate limit: 10 requests/min/IP in production (HTTP 429).

## What the frontend does

1. **Token storage**: access token only in memory (`AuthContext`); never `localStorage`/`sessionStorage`. On page load the session is restored with the HttpOnly cookie (`POST /auth/refresh`, `credentials: "include"`, then `GET /auth/me`). Concurrent refreshes share one request (`authApi.refreshSession`) because refresh tokens are single-use and React StrictMode runs effects twice in dev.
2. **Same origin**: calls go to `/api/v1/...` on the page's own origin; the Vite proxy forwards them to the auth service. This is what makes the cookie work and avoids CORS (the provider registers **no CORS plugin**). The proxy must not rewrite the path.
3. **Protected routes**: `/` and `/room/:id` need a session; `/login` is the first page and returns the user to where they came from.
4. **Display name**: derived from the email local part (the provider has no name field) and written to `UserContext`; shown to other participants and in the lobby.
5. **Error UX**: the envelope's `error`/`message` is shown inline; 502–504 shows "authentication service unavailable".
6. **Sign out**: `DELETE /auth/logout` (revokes the session and clears the cookie), then local state is cleared.

## Dev-only admin login

Identifier containing `admin` (case-insensitive) with the password **equal to the identifier** (`admin`/`admin`, `admin2`/`admin2`, `admin3`/`admin3` …) signs in **locally, with no request to the auth service**. Enabled when `import.meta.env.DEV` or `VITE_ALLOW_DEV_LOGIN=true`; a production build without the flag has no bypass. The session lives in `sessionStorage` only (survives reload, not the tab). It is a front-end gate for testing: Connect-Backend does not verify tokens yet, so it protects nothing server-side.

## Not built / open

Guest access? Email verification required before joining? Sending the access token to Connect-Backend (needs backend ADR-0004 and claim names `sub` vs `userId` — provider decides). Google sign-in, password reset, session management UI. Provider defects found and fixed while integrating (refresh returned the token *hash*, refresh route stripped `x-client-type`, refresh threw on unknown tokens, logout did not clear the cookie path) are listed in the provider's gap analysis.
