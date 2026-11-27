import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Lock, LogIn, UserPlus, Eye, EyeOff } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import '../LandingPage/LandingPage.css'
import './LoginPage.css'

type Mode = 'login' | 'register'

export default function LoginPage() {
  const { status, login, register } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'

  const [mode, setMode] = useState<Mode>('login')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (status === 'authenticated') return <Navigate to={from} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (mode === 'register' && password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'login') await login(identifier, password)
      else await register(identifier, password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.')
      setBusy(false)
    }
  }

  function switchMode(next: Mode) {
    setMode(next)
    setError('')
  }

  const isLogin = mode === 'login'

  return (
    <div className="landing">
      <div className="landing__bg" aria-hidden>
        <div className="landing__orb landing__orb--1" />
        <div className="landing__orb landing__orb--2" />
        <div className="landing__orb landing__orb--3" />
      </div>

      <div className="landing__content">
        <div className="landing__brand">
          <div className="landing__logo"><Lock size={20} /></div>
          <span className="landing__wordmark">Connect</span>
        </div>

        <div className="landing__hero">
          <h1 className="landing__greeting">{isLogin ? 'Welcome back.' : 'Create your account.'}</h1>
          <p className="landing__sub">Secure, end-to-end encrypted video meetings.</p>
        </div>

        <form className="landing__card login__form" onSubmit={submit} noValidate>
          <div className="login__field">
            <label className="landing__form-label" htmlFor="login-identifier">
              {isLogin ? 'Email or username' : 'Email'}
            </label>
            <input
              id="login-identifier"
              className="landing__input"
              type={isLogin ? 'text' : 'email'}
              autoComplete={isLogin ? 'username' : 'email'}
              autoCapitalize="none"
              autoCorrect="off"
              autoFocus
              placeholder="you@example.com"
              value={identifier}
              onChange={e => setIdentifier(e.target.value)}
              required
            />
          </div>

          <div className="login__field">
            <label className="landing__form-label" htmlFor="login-password">Password</label>
            <div className="login__password">
              <input
                id="login-password"
                className="landing__input"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isLogin ? 'current-password' : 'new-password'}
                placeholder={isLogin ? 'Your password' : 'At least 8 characters'}
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className="login__eye"
                onClick={() => setShowPassword(v => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {error && <p className="landing__error" role="alert">{error}</p>}

          <button
            type="submit"
            className="landing__btn landing__btn--primary"
            disabled={busy || !identifier.trim() || !password}
          >
            {busy
              ? <span className="landing__spinner" />
              : isLogin ? <><LogIn size={18} /> Sign in</> : <><UserPlus size={18} /> Create account</>}
          </button>

          <div className="login__switch">
            {isLogin ? 'New to Connect?' : 'Already have an account?'}{' '}
            <button type="button" className="landing__link login__switch-btn"
              onClick={() => switchMode(isLogin ? 'register' : 'login')}>
              {isLogin ? 'Create an account' : 'Sign in'}
            </button>
          </div>
        </form>

        <p className="landing__footer">
          <Lock size={11} /> All meetings are AES-256-GCM encrypted
        </p>
      </div>
    </div>
  )
}
