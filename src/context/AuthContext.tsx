import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  loginWithEmail, registerWithEmail, refreshSession, logoutRequest, matchDevLogin, reportLogin,
  type AuthUser, type Session,
} from '../lib/authApi'
import { useUser } from './UserContext'

type Status = 'loading' | 'authenticated' | 'anonymous'

interface AuthContextType {
  status: Status
  user: AuthUser | null
  /** Held in memory only (ADR-0001); never written to storage. */
  accessToken: string | null
  login: (identifier: string, password: string) => Promise<void>
  register: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | null>(null)

// The admin shortcut has no server session, so it survives a reload through
// sessionStorage (cleared when the tab closes).
const DEV_SESSION_KEY = 'connect_dev_user'

function readDevSession(): AuthUser | null {
  try {
    const raw = sessionStorage.getItem(DEV_SESSION_KEY)
    if (!raw) return null
    const { identifier } = JSON.parse(raw) as { identifier: string }
    return matchDevLogin(identifier, identifier)
  } catch {
    return null
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { setName } = useUser()
  const [status, setStatus] = useState<Status>('loading')
  const [user, setUser] = useState<AuthUser | null>(null)
  const [accessToken, setAccessToken] = useState<string | null>(null)

  const apply = useCallback((session: Session | null) => {
    setUser(session?.user ?? null)
    setAccessToken(session?.accessToken ?? null)
    setStatus(session ? 'authenticated' : 'anonymous')
    if (session) setName(session.user.displayName)
  }, [setName])

  // Restore the session on page load: dev shortcut first, then the refresh cookie
  useEffect(() => {
    let cancelled = false
    async function restore() {
      const dev = readDevSession()
      if (dev) { if (!cancelled) apply({ accessToken: '', user: dev }); return }
      try {
        const session = await refreshSession()
        if (!cancelled) apply(session)
      } catch {
        if (!cancelled) apply(null)
      }
    }
    void restore()
    return () => { cancelled = true }
  }, [apply])

  const login = useCallback(async (identifier: string, password: string) => {
    const dev = matchDevLogin(identifier, password)
    if (dev) {
      sessionStorage.setItem(DEV_SESSION_KEY, JSON.stringify({ identifier: identifier.trim() }))
      apply({ accessToken: '', user: dev })
      reportLogin(dev.email)
      return
    }
    const session = await loginWithEmail(identifier.trim(), password)
    apply(session)
    reportLogin(session.user.email)
  }, [apply])

  const register = useCallback(async (email: string, password: string) => {
    const session = await registerWithEmail(email.trim(), password)
    apply(session)
    reportLogin(session.user.email)
  }, [apply])

  const logout = useCallback(async () => {
    const wasDev = user?.dev
    sessionStorage.removeItem(DEV_SESSION_KEY)
    apply(null)
    if (!wasDev) await logoutRequest().catch(() => { /* already signed out server-side */ })
  }, [apply, user])

  const value = useMemo(
    () => ({ status, user, accessToken, login, register, logout }),
    [status, user, accessToken, login, register, logout]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
