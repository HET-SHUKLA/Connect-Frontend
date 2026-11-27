import { useState, useRef, useEffect, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { Plus, LogIn, ArrowRight, Lock, LogOut } from 'lucide-react'
import './LandingPage.css'

import { API_URL as API } from '../../lib/config'

const CODE_LEN = 6

export default function LandingPage() {
  const navigate = useNavigate()
  const { user, logout } = useAuth()
  const name = user?.displayName ?? ''

  const [view, setView] = useState<'home' | 'join'>('home')
  const [code, setCode] = useState(Array(CODE_LEN).fill(''))
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const codeRefs = useRef<(HTMLInputElement | null)[]>([])

  useEffect(() => { if (view === 'home') setError('') }, [view])

  async function doCreate() {
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/rooms`, { method: 'POST' })
      if (!res.ok) throw new Error('Server error')
      const data = await res.json()
      navigate(`/room/${data.roomId}`)
    } catch {
      setError('Could not create a room. Is the server running?')
      setLoading(false)
    }
  }

  async function doJoin() {
    const roomId = code.join('').toUpperCase()
    if (roomId.length < CODE_LEN) { setError(`Enter the full ${CODE_LEN}-character code.`); return }
    setLoading(true); setError('')
    try {
      const res = await fetch(`${API}/rooms/${roomId}`)
      if (!res.ok) { setError('Room not found. Check the code and try again.'); setLoading(false); return }
      navigate(`/room/${roomId}`)
    } catch {
      setError('Could not reach server.')
      setLoading(false)
    }
  }

  function handleCodeChange(idx: number, val: string) {
    const char = val.replace(/[^a-zA-Z0-9]/g, '').slice(-1).toUpperCase()
    const next = [...code]; next[idx] = char; setCode(next)
    if (char && idx < CODE_LEN - 1) codeRefs.current[idx + 1]?.focus()
  }

  function handleCodeKey(idx: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && !code[idx] && idx > 0) codeRefs.current[idx - 1]?.focus()
    if (e.key === 'Enter') doJoin()
  }

  function handleCodePaste(e: React.ClipboardEvent) {
    e.preventDefault()
    const text = e.clipboardData.getData('text').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, CODE_LEN)
    const next = Array(CODE_LEN).fill('')
    for (let i = 0; i < CODE_LEN; i++) next[i] = text[i] ?? ''
    setCode(next)
    codeRefs.current[Math.min(text.length, CODE_LEN - 1)]?.focus()
  }

  const greeting = (() => {
    const h = new Date().getHours()
    if (h < 12) return 'Good morning'
    if (h < 18) return 'Good afternoon'
    return 'Good evening'
  })()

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
        <button className="landing__link landing__signout" onClick={() => void logout()}>
          <LogOut size={13} /> Signed in as {name} · Sign out
        </button>

        <div className="landing__hero">
          <h1 className="landing__greeting">
            {greeting}{name ? `, ${name.split(' ')[0]}` : ''}.
          </h1>
          <p className="landing__sub">Secure, end-to-end encrypted video meetings.</p>
        </div>

        <div className="landing__card">
          {view === 'home' && (
            <div className="landing__actions">
              <button className="landing__btn landing__btn--primary"
                onClick={doCreate} disabled={loading}>
                <Plus size={18} /> New Meeting
              </button>
              <div className="landing__or"><span>or</span></div>
              <button className="landing__btn landing__btn--secondary"
                onClick={() => setView('join')} disabled={loading}>
                <LogIn size={18} /> Join with Code
              </button>
            </div>
          )}

          {view === 'join' && (
            <div className="landing__form">
              <p className="landing__form-label">Enter meeting code</p>
              <div className="landing__otp" onPaste={handleCodePaste}>
                {code.map((c, i) => (
                  <input key={i} ref={el => { codeRefs.current[i] = el }}
                    className="landing__otp-box" value={c} maxLength={1}
                    autoFocus={i === 0}
                    onChange={e => handleCodeChange(i, e.target.value)}
                    onKeyDown={e => handleCodeKey(i, e)} />
                ))}
              </div>
              {error && <p className="landing__error">{error}</p>}
              <div className="landing__form-row">
                <button className="landing__link"
                  onClick={() => { setView('home'); setCode(Array(CODE_LEN).fill('')); setError('') }}>
                  ← Back
                </button>
                <button className="landing__btn landing__btn--primary landing__btn--sm"
                  onClick={doJoin} disabled={loading || code.join('').length < CODE_LEN}>
                  {loading ? <span className="landing__spinner" /> : <>Join <ArrowRight size={15} /></>}
                </button>
              </div>
            </div>
          )}

          {error && view === 'home' && <p className="landing__error">{error}</p>}
        </div>

        <p className="landing__footer">
          <Lock size={11} /> All meetings are AES-256-GCM encrypted
        </p>
      </div>
    </div>
  )
}