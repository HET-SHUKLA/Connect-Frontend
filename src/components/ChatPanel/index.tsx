import { useEffect, useRef, useState, type FormEvent } from 'react'
import { X, Send, Lock } from 'lucide-react'
import './ChatPanel.css'

export interface ChatLine {
  id: string
  from: string
  text: string
  mine: boolean
  time: number
}

interface ChatPanelProps {
  messages: ChatLine[]
  onSend: (text: string) => void
  onClose: () => void
}

export default function ChatPanel({ messages, onSend, onClose }: ChatPanelProps) {
  const [draft, setDraft] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }) }, [messages])

  function submit(e: FormEvent) {
    e.preventDefault()
    const text = draft.trim()
    if (!text) return
    onSend(text)
    setDraft('')
  }

  return (
    <div className="chat-panel">
      <div className="chat-panel__header">
        <h3>Chat</h3>
        <button className="chat-panel__close" onClick={onClose} aria-label="Close chat"><X size={18} /></button>
      </div>
      <div className="chat-panel__note"><Lock size={11} /> Messages are end-to-end encrypted</div>

      <div className="chat-panel__list">
        {messages.length === 0 && <p className="chat-panel__empty">No messages yet.</p>}
        {messages.map(m => (
          <div key={m.id} className={`chat-msg ${m.mine ? 'chat-msg--mine' : ''}`}>
            <span className="chat-msg__meta">
              {m.mine ? 'You' : m.from} · {new Date(m.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
            <span className="chat-msg__text">{m.text}</span>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="chat-panel__form" onSubmit={submit}>
        <input
          className="chat-panel__input"
          value={draft}
          onChange={e => setDraft(e.target.value)}
          placeholder="Send a message"
          maxLength={1000}
          autoFocus
        />
        <button type="submit" className="chat-panel__send" disabled={!draft.trim()} aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  )
}
