import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Mic, MicOff, Video, VideoOff, Wifi, Lock, AlertCircle } from 'lucide-react'
import { useUser } from '../../context/UserContext'
import { SIGNALING_URL } from '../../lib/config'

import { connect, on, send, disconnect } from '../../lib/socket'
import {
  initDevice, setupTransport, produceStream, produceTrack,
  consumeProducer, waitFor, initE2eeWorker, onE2eeEvent, onConnectionState, isE2eeSupported,
  toggleMic, toggleCamera, resetState,
} from '../../lib/mediasoupClient'
import {
  generateKeyPair, exportPublicKey,
  importPublicKey, deriveSharedKey,
  encryptRoomKey, decryptRoomKey,
} from '../../lib/keyExchange'
import { generateRoomKey, keyFingerprint, encryptText, decryptText } from '../../lib/crypto'
import type { PeerInfo } from '../../types'

import ControlBar from '../../components/ControlBar'
import VideoTile from '../../components/VideoTile'
import LocalVideo from '../../components/LocalVideo'
import DeviceSelector, { type DeviceChoices } from '../../components/DeviceSelector'
import ChatPanel, { type ChatLine } from '../../components/ChatPanel'
import ParticipantsPanel, { type Participant } from '../../components/ParticipantsPanel'
import Toast, { useToasts } from '../../components/Toast'
import './MeetingPage.css'

type Phase = 'lobby' | 'connecting' | 'connected' | 'error'

const KEY_WAIT_MS = 15000

const MEDIA_CONSTRAINTS: MediaStreamConstraints = {
  video: { width: { ideal: 1280 }, height: { ideal: 720 } },
  audio: { echoCancellation: true, noiseSuppression: true },
}

// Camera/mic can be missing or denied: fall back so the user can still join and listen
async function getLocalStream(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices) return null
  const attempts: MediaStreamConstraints[] = [
    MEDIA_CONSTRAINTS,
    { audio: MEDIA_CONSTRAINTS.audio },
    { video: MEDIA_CONSTRAINTS.video },
  ]
  for (const constraints of attempts) {
    try { return await navigator.mediaDevices.getUserMedia(constraints) } catch { /* try the next one */ }
  }
  return null
}

export default function MeetingPage() {
  const { roomId } = useParams<{ roomId: string }>()
  const navigate = useNavigate()
  const { name } = useUser()

  // ── Phase ────────────────────────────────────────────────────────
  const [phase, setPhase] = useState<Phase>('lobby')
  const [statusMsg, setStatusMsg] = useState('')
  const [errorMsg, setErrorMsg] = useState('')

  // ── Pre-join preview ─────────────────────────────────────────────
  const previewVideoRef = useRef<HTMLVideoElement>(null)
  const previewStreamRef = useRef<MediaStream | null>(null)
  const [previewMic, setPreviewMic] = useState(true)
  const [previewCam, setPreviewCam] = useState(true)
  const [permissionError, setPermissionError] = useState('')

  // ── Meeting state ────────────────────────────────────────────────
  const localStreamRef = useRef<MediaStream | null>(null)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map())
  const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map())
  const emptyStream = useMemo(() => new MediaStream(), [])
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(true)
  const [e2eeActive, setE2eeActive] = useState(false)
  const [securityCode, setSecurityCode] = useState('')
  const [showParticipants, setShowParticipants] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showChat, setShowChat] = useState(false)
  const showChatRef = useRef(false)
  const [chatMessages, setChatMessages] = useState<ChatLine[]>([])
  const [chatUnread, setChatUnread] = useState(0)
  const [deviceChoices, setDeviceChoices] = useState<DeviceChoices>({
    audioInput: '', videoInput: '', audioOutput: 'default',
  })

  // Everyone else in the room, kept in a ref for socket handlers + mirrored to state
  const peersRef = useRef<Map<string, PeerInfo>>(new Map())
  const [peerList, setPeerList] = useState<PeerInfo[]>([])
  const syncPeers = useCallback(() => setPeerList(Array.from(peersRef.current.values())), [])

  // ── E2EE internals ───────────────────────────────────────────────
  const pendingProducers = useRef<Array<{ producerId: string; peerId: string }>>([])
  const isReady = useRef(false)
  const myPeerId = useRef('')
  const [myId, setMyId] = useState('')
  const keyPair = useRef<CryptoKeyPair | null>(null)
  const roomKey = useRef<CryptoKey | null>(null)
  // Peers that joined before we held the room key; they get it as soon as we do
  const pendingKeyRecipients = useRef<Set<string>>(new Set())
  const keyWaiter = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null)
  const warnedDrops = useRef<Set<string>>(new Set())

  // ── Toasts ───────────────────────────────────────────────────────
  const { toasts, addToast, removeToast } = useToasts()

  // ── Participants ─────────────────────────────────────────────────
  const participants: Participant[] = [
    { peerId: myId || 'me', name: name || 'You', isLocal: true, isMuted: !micOn, isVideoOff: !camOn },
    ...peerList.map(p => ({
      peerId: p.peerId, name: p.name, isMuted: !p.micOn, isVideoOff: !p.camOn,
    })),
  ]

  // ── Cleanup on unmount (e.g. browser back button) ────────────────
  // If the component unmounts for any reason other than handleLeave(), we
  // still close the socket and reset mediasoup state so the server removes
  // the peer and the next session starts clean.
  useEffect(() => {
    return () => {
      localStreamRef.current?.getTracks().forEach(t => t.stop())
      previewStreamRef.current?.getTracks().forEach(t => t.stop())
      onConnectionState(null)
      disconnect()
      resetState()
    }
  }, [])

  // ═══════════════════════════════════════════════════════════════════
  // LOBBY — camera/mic preview
  // ═══════════════════════════════════════════════════════════════════
  useEffect(() => {
    if (phase !== 'lobby') return
    let cancelled = false

    async function startPreview() {
      if (!navigator.mediaDevices) {
        setPermissionError('Camera and microphone need a secure (HTTPS) connection.')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return }
        previewStreamRef.current = stream
        if (previewVideoRef.current) previewVideoRef.current.srcObject = stream
      } catch {
        if (!cancelled) setPermissionError('Camera or microphone access was denied. You can still join and listen.')
      }
    }

    startPreview()
    return () => {
      cancelled = true
      previewStreamRef.current?.getTracks().forEach(t => t.stop())
      previewStreamRef.current = null
    }
  }, [phase])

  function togglePreviewMic() {
    setPreviewMic(v => {
      const next = !v
      previewStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = next })
      return next
    })
  }

  function togglePreviewCam() {
    setPreviewCam(v => {
      const next = !v
      previewStreamRef.current?.getVideoTracks().forEach(t => { t.enabled = next })
      return next
    })
  }

  // ═══════════════════════════════════════════════════════════════════
  // ROOM KEY
  // ═══════════════════════════════════════════════════════════════════
  // The first peer in a room (decided by the server) generates the key. Every
  // peer that holds the key wraps it for each newcomer with an ECDH-derived
  // key and sends it through the server, which only relays opaque bytes.

  async function sendRoomKeyToPeer(peer: PeerInfo) {
    const key = roomKey.current
    const pair = keyPair.current
    if (!key || !pair) return
    try {
      const theirKey = await importPublicKey(peer.publicKey)
      const shared = await deriveSharedKey(pair.privateKey, theirKey)
      const encrypted = await encryptRoomKey(shared, key)
      send({ type: 'key-exchange', targetPeerId: peer.peerId, encryptedRoomKey: encrypted })
    } catch (err) {
      console.error('[sendRoomKeyToPeer]', err)
    }
  }

  async function adoptRoomKey(key: CryptoKey) {
    roomKey.current = key
    const waiting = keyWaiter.current
    keyWaiter.current = null
    waiting?.resolve()
    // Hand the key to everyone who joined before we had it
    for (const peerId of pendingKeyRecipients.current) {
      const peer = peersRef.current.get(peerId)
      if (peer) await sendRoomKeyToPeer(peer)
    }
    pendingKeyRecipients.current.clear()
  }

  function waitForRoomKey(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      keyWaiter.current = { resolve, reject }
      setTimeout(() => {
        if (keyWaiter.current?.resolve === resolve) {
          keyWaiter.current = null
          reject(new Error('No participant shared the encryption key. Please try joining again.'))
        }
      }, KEY_WAIT_MS)
    })
  }

  async function handleKeyExchange(fromPeerId: string, encryptedRoomKey: string) {
    if (roomKey.current || !keyPair.current) return // first valid key wins
    const sender = peersRef.current.get(fromPeerId)
    if (!sender) return
    try {
      const senderPub = await importPublicKey(sender.publicKey)
      const shared = await deriveSharedKey(keyPair.current.privateKey, senderPub)
      const key = await decryptRoomKey(shared, encryptedRoomKey)
      if (!roomKey.current) await adoptRoomKey(key)
    } catch (err) {
      console.error('[handleKeyExchange] ignoring unusable key', err)
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // JOIN
  // ═══════════════════════════════════════════════════════════════════
  async function joinRoom() {
    if (!roomId) return
    if (!isE2eeSupported()) {
      setErrorMsg('This browser cannot encrypt calls end-to-end. Use a recent Chrome, Edge, Safari or Firefox over HTTPS.')
      setPhase('error')
      return
    }

    setPhase('connecting')
    setMicOn(previewMic)
    setCamOn(previewCam)

    // Stop preview — we'll get a fresh stream via getUserMedia below
    previewStreamRef.current?.getTracks().forEach(t => t.stop())
    previewStreamRef.current = null

    try {
      keyPair.current = await generateKeyPair()
      const publicKey = await exportPublicKey(keyPair.current.publicKey)

      setStatusMsg('Connecting…')
      await connect(SIGNALING_URL)

      // Register persistent handlers BEFORE joining so no message is missed.
      on('new-producer', (msg) => { void handleNewProducer(msg.producerId, msg.peerId) })
      on('peer-joined', (msg) => {
        const peer: PeerInfo = msg.peer
        peersRef.current.set(peer.peerId, peer)
        syncPeers()
        addToast(`${peer.name} joined the meeting`, 'join')
        if (roomKey.current) void sendRoomKeyToPeer(peer)
        else pendingKeyRecipients.current.add(peer.peerId)
      })
      on('peer-left', (msg) => {
        const peer = peersRef.current.get(msg.peerId)
        if (peer) addToast(`${peer.name} left the meeting`, 'leave')
        peersRef.current.delete(msg.peerId)
        pendingKeyRecipients.current.delete(msg.peerId)
        remoteStreamsRef.current.delete(msg.peerId)
        setRemoteStreams(new Map(remoteStreamsRef.current))
        syncPeers()
        // Everyone who could have sent us the key is gone: start a fresh one
        if (!roomKey.current && keyWaiter.current && peersRef.current.size === 0) {
          void generateRoomKey().then(adoptRoomKey)
        }
      })
      on('peer-media-state', (msg) => {
        const peer = peersRef.current.get(msg.peerId)
        if (!peer) return
        peersRef.current.set(msg.peerId, { ...peer, micOn: msg.micOn, camOn: msg.camOn })
        syncPeers()
      })
      on('chat-received', (msg) => { void handleChat(msg.fromPeerId, msg.ciphertext) })
      on('key-exchange-received', (msg) => { void handleKeyExchange(msg.fromPeerId, msg.encryptedRoomKey) })

      // Create waitFor promises BEFORE sending join-room.
      const joinedPromise       = waitFor('joined-room')
      const capabilitiesPromise = waitFor('router-rtp-capabilities')
      const joinErrorPromise    = waitFor('join-error').then(m => { throw new Error(m.reason) })

      send({ type: 'join-room', roomId, name: name || 'Guest', publicKey })

      const joinedMsg = await Promise.race([joinedPromise, joinErrorPromise])
      myPeerId.current = joinedMsg.peerId
      setMyId(joinedMsg.peerId)
      for (const peer of joinedMsg.peers as PeerInfo[]) peersRef.current.set(peer.peerId, peer)
      syncPeers()

      // ── Room key ──
      setStatusMsg('Securing the call…')
      if (joinedMsg.peers.length === 0) {
        await adoptRoomKey(await generateRoomKey())
      } else {
        const keyReceived = waitForRoomKey()
        if (roomKey.current) keyWaiter.current = null
        else await keyReceived
      }

      // The worker must hold the key before anything is sent or received
      await initE2eeWorker(roomKey.current!)
      onE2eeEvent((e) => {
        const id = `${e.operation}:${e.reason}`
        if (warnedDrops.current.has(id)) return
        warnedDrops.current.add(id)
        addToast(
          e.operation === 'decrypt'
            ? 'Could not decrypt media from a participant — compare the security code'
            : 'Outgoing media is being blocked: no valid encryption key',
          'error'
        )
      })
      onConnectionState((_direction, state) => {
        if (state === 'failed') {
          addToast('Media connection failed. Both devices must be on the same network, with UDP/TCP 40000-49151 reachable on the host.', 'error')
        }
      })
      setSecurityCode(await keyFingerprint(roomKey.current!))
      setE2eeActive(true)

      setStatusMsg('Loading device…')
      const capMsg = await capabilitiesPromise
      await initDevice(capMsg.rtpCapabilities)

      setStatusMsg('Creating transports…')
      const sendCreated = waitFor('transport-created', m => m.direction === 'send')
      send({ type: 'create-transport', roomId, direction: 'send' })
      setupTransport(await sendCreated, send, roomId)

      const recvCreated = waitFor('transport-created', m => m.direction === 'receive')
      send({ type: 'create-transport', roomId, direction: 'receive' })
      setupTransport(await recvCreated, send, roomId)

      setStatusMsg('Starting camera…')
      const stream = await getLocalStream()
      let startMic = previewMic
      let startCam = previewCam
      if (stream) {
        const hasAudio = stream.getAudioTracks().length > 0
        const hasVideo = stream.getVideoTracks().length > 0
        startMic = hasAudio && previewMic
        startCam = hasVideo && previewCam
        stream.getAudioTracks().forEach(t => { t.enabled = startMic })
        stream.getVideoTracks().forEach(t => { t.enabled = startCam })
        localStreamRef.current = stream
        setLocalStream(stream)
        setDeviceChoices(c => ({
          ...c,
          audioInput: stream.getAudioTracks()[0]?.getSettings().deviceId ?? '',
          videoInput: stream.getVideoTracks()[0]?.getSettings().deviceId ?? '',
        }))
        await produceStream(stream)
      } else {
        startMic = false
        startCam = false
        addToast('No camera or microphone available — you can listen only', 'info')
      }
      setMicOn(startMic)
      setCamOn(startCam)
      send({ type: 'media-state', micOn: startMic, camOn: startCam })
      if (!startMic) toggleMic(false)
      if (!startCam) toggleCamera(false)

      // Flush any producers that arrived while we were setting up
      isReady.current = true
      for (const { producerId, peerId } of pendingProducers.current) {
        await consumeFrom(producerId, peerId)
      }
      pendingProducers.current = []

      setPhase('connected')
      addToast('You joined the meeting', 'join')

    } catch (err: any) {
      console.error('[joinRoom]', err)
      disconnect()
      resetState()
      setErrorMsg(err?.message ?? 'Connection failed')
      setPhase('error')
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────
  async function consumeFrom(producerId: string, peerId: string) {
    try {
      const consumer = await consumeProducer(producerId, roomId!, send)
      addRemoteTrack(peerId, consumer.track)
    } catch (err) {
      console.error('[consume]', err)
      addToast('Could not receive a participant\u2019s media', 'error')
    }
  }

  function addRemoteTrack(peerId: string, track: MediaStreamTrack) {
    if (peerId === myPeerId.current) return
    const previous = remoteStreamsRef.current.get(peerId)
    // A fresh MediaStream per change makes the <video> re-attach (needed by Safari)
    const stream = new MediaStream([...(previous?.getTracks() ?? []), track])
    remoteStreamsRef.current.set(peerId, stream)
    setRemoteStreams(new Map(remoteStreamsRef.current))
  }

  async function handleNewProducer(producerId: string, peerId: string) {
    if (peerId === myPeerId.current) return
    if (!isReady.current) {
      pendingProducers.current.push({ producerId, peerId })
      return
    }
    await consumeFrom(producerId, peerId)
  }

  // ── Chat (encrypted with the room key; the server only sees ciphertext) ──
  async function handleChat(fromPeerId: string, ciphertext: string) {
    const key = roomKey.current
    if (!key) return
    try {
      const text = await decryptText(key, ciphertext)
      const from = peersRef.current.get(fromPeerId)?.name ?? 'Someone'
      setChatMessages(prev => [...prev, { id: crypto.randomUUID(), from, text, mine: false, time: Date.now() }])
      if (!showChatRef.current) setChatUnread(n => n + 1)
    } catch {
      addToast('Received a chat message that could not be decrypted', 'error')
    }
  }

  async function handleSendChat(text: string) {
    const key = roomKey.current
    if (!key) return
    send({ type: 'chat-message', ciphertext: await encryptText(key, text) })
    setChatMessages(prev => [...prev, { id: crypto.randomUUID(), from: name || 'You', text, mine: true, time: Date.now() }])
  }

  function handleToggleChat() {
    const next = !showChat
    showChatRef.current = next
    setShowChat(next)
    if (next) { setChatUnread(0); setShowParticipants(false) }
  }

  // ── Controls ─────────────────────────────────────────────────────
  function handleToggleMic() {
    const next = !micOn
    toggleMic(next)
    localStreamRef.current?.getAudioTracks().forEach(t => { t.enabled = next })
    setMicOn(next)
    send({ type: 'media-state', micOn: next, camOn })
  }

  function handleToggleCam() {
    const next = !camOn
    toggleCamera(next)
    localStreamRef.current?.getVideoTracks().forEach(t => { t.enabled = next })
    setCamOn(next)
    send({ type: 'media-state', micOn, camOn: next })
  }

  async function switchInput(kind: 'audio' | 'video', deviceId: string) {
    const fresh = await navigator.mediaDevices.getUserMedia(
      kind === 'audio' ? { audio: { deviceId: { exact: deviceId } } } : { video: { deviceId: { exact: deviceId } } }
    )
    const track = fresh.getTracks()[0]
    track.enabled = kind === 'audio' ? micOn : camOn
    await produceTrack(track)
    const kept = (localStreamRef.current?.getTracks() ?? []).filter(t => t.kind !== kind)
    localStreamRef.current?.getTracks().filter(t => t.kind === kind).forEach(t => t.stop())
    const next = new MediaStream([...kept, track])
    localStreamRef.current = next
    setLocalStream(next)
  }

  async function handleDeviceChange(next: DeviceChoices) {
    const prev = deviceChoices
    setDeviceChoices(next)
    try {
      if (next.audioInput !== prev.audioInput) await switchInput('audio', next.audioInput)
      if (next.videoInput !== prev.videoInput) await switchInput('video', next.videoInput)
    } catch (err) {
      console.error('[handleDeviceChange]', err)
      addToast('Could not switch that device', 'error')
      setDeviceChoices(prev)
    }
  }

  function handleLeave() {
    localStreamRef.current?.getTracks().forEach(t => t.stop())
    localStreamRef.current = null
    disconnect()   // the server removes the peer immediately
    resetState()   // so the next join starts clean
    navigate('/')
  }

  // ═══════════════════════════════════════════════════════════════════
  // RENDER
  // ═══════════════════════════════════════════════════════════════════

  // ── LOBBY ──
  if (phase === 'lobby') {
    return (
      <div className="lobby">
        <Toast toasts={toasts} onRemove={removeToast} />

        <div className="lobby__inner">
          {/* Preview */}
          <div className="lobby__preview">
            <div className={`lobby__cam-box ${!previewCam ? 'lobby__cam-box--off' : ''}`}>
              {!previewCam && (
                <div className="lobby__cam-off">
                  <VideoOff size={32} className="lobby__cam-off-icon" />
                  <span>Camera is off</span>
                </div>
              )}
              <video ref={previewVideoRef} autoPlay muted playsInline className="lobby__video" />
              <div className="lobby__preview-controls">
                <button
                  className={`lobby__ctrl ${!previewMic ? 'lobby__ctrl--off' : ''}`}
                  onClick={togglePreviewMic}
                >
                  {previewMic ? <Mic size={18} /> : <MicOff size={18} />}
                </button>
                <button
                  className={`lobby__ctrl ${!previewCam ? 'lobby__ctrl--off' : ''}`}
                  onClick={togglePreviewCam}
                >
                  {previewCam ? <Video size={18} /> : <VideoOff size={18} />}
                </button>
              </div>
            </div>

            {permissionError && (
              <div className="lobby__perm-error">
                <AlertCircle size={16} />
                {permissionError}
              </div>
            )}
          </div>

          {/* Right panel */}
          <div className="lobby__panel">
            <div className="lobby__room-info">
              <p className="lobby__room-label">Joining room</p>
              <h2 className="lobby__room-id">{roomId}</h2>
              <div className="lobby__e2ee-badge">
                <Lock size={11} />
                End-to-end encrypted
              </div>
            </div>

            <div className="lobby__name-info">
              <p className="lobby__name-label">Joining as</p>
              <p className="lobby__name-value">{name || 'Guest'}</p>
            </div>

            <button className="lobby__join-btn" onClick={joinRoom}>
              <Wifi size={18} />
              Join Meeting
            </button>

            <button className="lobby__back-btn" onClick={() => navigate('/')}>
              ← Back
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── CONNECTING ──
  if (phase === 'connecting') {
    return (
      <div className="meeting-loader">
        <div className="meeting-loader__spinner" />
        <p className="meeting-loader__msg">{statusMsg}</p>
      </div>
    )
  }

  // ── ERROR ──
  if (phase === 'error') {
    return (
      <div className="meeting-loader">
        <AlertCircle size={40} color="var(--danger)" />
        <p className="meeting-loader__msg meeting-loader__msg--error">{errorMsg}</p>
        <button className="lobby__join-btn" style={{ marginTop: 24 }} onClick={() => navigate('/')}>
          Back to Home
        </button>
      </div>
    )
  }

  // ── CONNECTED ──
  const tileCount = peerList.length

  return (
    <div className="meeting">
      <Toast toasts={toasts} onRemove={removeToast} />

      <div className={`meeting__grid meeting__grid--${Math.min(tileCount, 6)}`}>
        {tileCount === 0 && (
          <div className="meeting__empty">
            <div className="meeting__empty-icon">
              <Lock size={24} />
            </div>
            <p className="meeting__empty-title">You're the only one here</p>
            <p className="meeting__empty-sub">
              Share the room code <strong>{roomId}</strong> to invite others
            </p>
          </div>
        )}

        {peerList.map((peer) => (
          <VideoTile
            key={peer.peerId}
            stream={remoteStreams.get(peer.peerId) ?? emptyStream}
            name={peer.name}
            isMuted={!peer.micOn}
            isVideoOff={!peer.camOn}
            sinkId={deviceChoices.audioOutput}
            isAnimatingIn
          />
        ))}
      </div>

      {/* Local PiP — bottom right */}
      <div className="meeting__local">
        <LocalVideo
          stream={localStream}
          name={name || 'You'}
          micOn={micOn}
          camOn={camOn}
        />
      </div>

      <ControlBar
        micOn={micOn}
        camOn={camOn}
        e2eeActive={e2eeActive}
        roomId={roomId!}
        participantCount={participants.length}
        chatUnread={chatUnread}
        onToggleMic={handleToggleMic}
        onToggleCam={handleToggleCam}
        onToggleParticipants={() => setShowParticipants(v => !v)}
        onToggleSettings={() => setShowSettings(v => !v)}
        onToggleChat={handleToggleChat}
        onLeave={handleLeave}
      />

      {showParticipants && (
        <ParticipantsPanel
          participants={participants}
          onClose={() => setShowParticipants(false)}
          e2eeActive={e2eeActive}
          securityCode={securityCode}
        />
      )}

      {showChat && (
        <ChatPanel messages={chatMessages} onSend={handleSendChat} onClose={handleToggleChat} />
      )}

      {showSettings && (
        <DeviceSelector
          choices={deviceChoices}
          onChange={handleDeviceChange}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  )
}
