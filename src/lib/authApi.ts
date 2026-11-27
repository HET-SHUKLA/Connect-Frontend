import { API_URL, AUTH_API_URL } from './config'

export interface AuthUser {
  id: string
  email: string
  displayName: string
  /** True for the local admin shortcut: no auth-service session exists. */
  dev?: boolean
}

interface Envelope<T> {
  success: boolean
  message?: string
  error?: string
  data: T
}

export class AuthApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

// Login shortcut for testing: any identifier containing "admin" whose password
// is the identifier itself (admin/admin, admin2/admin2, ...). It never reaches the
// auth service. Always on under `vite dev`; a production build needs the flag.
const DEV_LOGIN_ENABLED =
  import.meta.env.DEV || import.meta.env.VITE_ALLOW_DEV_LOGIN === 'true'

export function matchDevLogin(identifier: string, password: string): AuthUser | null {
  const id = identifier.trim().toLowerCase()
  if (!DEV_LOGIN_ENABLED || !id.includes('admin') || password !== identifier.trim()) return null
  return { id: `dev-${id}`, email: id, displayName: identifier.trim(), dev: true }
}

export function displayNameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email
  const words = local.replace(/[._-]+/g, ' ').trim()
  return words ? words.replace(/\b\w/g, c => c.toUpperCase()) : email
}

async function request<T>(
  path: string,
  init: RequestInit & { token?: string } = {}
): Promise<T> {
  const { token, headers, ...rest } = init
  let res: Response
  try {
    res = await fetch(`${AUTH_API_URL}${path}`, {
      ...rest,
      credentials: 'include', // the refresh token travels in an HttpOnly cookie
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        'X-Client-Type': 'web',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
    })
  } catch {
    throw new AuthApiError('Cannot reach the authentication service.', 0)
  }

  const body = (await res.json().catch(() => null)) as Envelope<T> | null
  if (!res.ok || !body?.success) {
    const unavailable = res.status >= 502 && res.status <= 504
    throw new AuthApiError(
      unavailable ? 'The authentication service is unavailable. Try again shortly.'
        : body?.error ?? body?.message ?? `Request failed (${res.status})`,
      res.status
    )
  }
  return body.data
}

interface TokenData {
  id: string
  accessToken: string
}

interface MeData {
  id: string
  email: string
  isEmailVerified: boolean
}

export interface Session {
  accessToken: string
  user: AuthUser
}

async function toSession({ accessToken }: TokenData): Promise<Session> {
  const me = await request<MeData>('/auth/me', { token: accessToken })
  return {
    accessToken,
    user: { id: me.id, email: me.email, displayName: displayNameFromEmail(me.email) },
  }
}

export async function loginWithEmail(email: string, password: string): Promise<Session> {
  const data = await request<TokenData>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  return toSession(data)
}

export async function registerWithEmail(email: string, password: string): Promise<Session> {
  const data = await request<TokenData>('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  return toSession(data)
}

// Refresh tokens rotate and are single-use, so concurrent callers (React
// StrictMode runs effects twice) must share one request.
let refreshing: Promise<Session> | null = null

export function refreshSession(): Promise<Session> {
  refreshing ??= request<TokenData>('/auth/refresh', { method: 'POST' })
    .then(toSession)
    .finally(() => { refreshing = null })
  return refreshing
}

export async function logoutRequest(): Promise<void> {
  await request<unknown>('/auth/logout', { method: 'DELETE' })
}

// Tells the backend a login happened so it appears in Grafana (informational, fire-and-forget)
export function reportLogin(user: string) {
  fetch(`${API_URL}/audit/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user }),
  }).catch(() => { /* telemetry only */ })
}
