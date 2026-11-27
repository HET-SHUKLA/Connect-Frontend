// Where the app finds its services.
//
// By default everything goes through the page's own origin: the Vite dev
// server proxies /api and /socket.io to Connect-Backend and /api/v1 to
// Authentication-Service. That keeps the page on HTTPS (required for camera
// and WebCrypto off localhost) without mixed-content or CORS problems.

function stripSlash(url: string) {
  return url.replace(/\/$/, '')
}

function backendOrigin(): string {
  const url = import.meta.env.VITE_BACKEND_URL as string | undefined
  return url ? stripSlash(url) : window.location.origin
}

function authOrigin(): string {
  const url = import.meta.env.VITE_AUTH_URL as string | undefined
  return url ? stripSlash(url) : window.location.origin
}

export const BACKEND_ORIGIN = backendOrigin()
export const API_URL = `${BACKEND_ORIGIN}/api`
export const SIGNALING_URL = BACKEND_ORIGIN
export const AUTH_API_URL = `${authOrigin()}/api/v1`
