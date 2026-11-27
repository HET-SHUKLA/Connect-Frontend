# 04 — Backend Contract (consumed by Connect-Frontend)

Connect-Backend **owns** this contract; this file is the frontend's mirror so you can work without the backend repo. The TypeScript copy is `src/types.ts` — keep it identical in meaning to the backend's `src/types.ts`. If you see drift between the two, the backend is the source of truth: ask the owner before "fixing" it on one side. Last verified 2026-11-01 (after the push-based key exchange revision).

## Base URL

By default the app talks to **its own origin** (`window.location.origin`): REST at `/api`, Socket.IO at `/socket.io`. In development the Vite proxy forwards those to Connect-Backend (`BACKEND_PROXY_TARGET`, default `http://localhost:8080`), so the page stays on HTTPS (needed for camera and WebCrypto off localhost, and it avoids mixed-content/CORS). For a separately hosted backend set `VITE_BACKEND_URL=https://…`. Resolution lives in `src/lib/config.ts` (`API_URL`, `SIGNALING_URL`).

## REST

| Method | Path | Response | Notes |
|---|---|---|---|
| POST | `/api/rooms` | `{ roomId }` | 6-char code from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`; no auth yet |
| GET | `/api/rooms/:roomId` | `{ roomId }` or `404 { error }` | Used to validate a code before navigating |
| GET | `/api/turn-credentials` | `{ iceServers }` | ICE servers (static env today) |

The former `/api/keys/:peerId` public-key registry no longer exists: public keys travel in `join-room` / `peer-joined`.

Planned changes (not yet in backend): `/api/v1` prefix, `Authorization: Bearer <token>` on room endpoints, room password, host controls.

## Socket.IO — each message is an event named after its `type`, payload is the JSON message (`socket.emit(msg.type, msg)`)

`PeerInfo = { peerId, name, publicKey, micOn, camOn }`

| Dir | `type` | Payload | Notes |
|---|---|---|---|
| C→S | `join-room` | `roomId, name, publicKey` | `publicKey` = base64 ECDH P-256 public key. Unknown room / invalid key ⇒ `join-error`, then the server disconnects |
| S→C | `joined-room` | `peerId, peers: PeerInfo[]` | Everyone already in the room. **Empty ⇒ you are first: generate the room key** |
| S→C | `peer-joined` | `peer: PeerInfo` | A newcomer; peers holding the room key must send it (`key-exchange`) |
| S→C | `router-rtp-capabilities` | `rtpCapabilities` | Load mediasoup `Device` |
| C→S | `create-transport` | `roomId, direction: "send"\|"receive"` | One per direction |
| S→C | `transport-created` | `id, iceParameters, iceCandidates, dtlsParameters, direction, iceServers` | Match by `direction` |
| C→S | `connect-transport` | `transportId, dtlsParameters` | Only your own transports |
| C→S | `produce` | `roomId, kind, rtpParameters` | Needs send transport |
| S→C | `produce-created` | `producerId` | |
| S→C | `new-producer` | `producerId, peerId` | Also replayed for existing producers on join |
| C→S | `consume` | `roomId, producerId, rtpCapabilities` | |
| S→C | `consumer-created` | `consumerId, producerId, kind, rtpParameters` | Match by `producerId` (several consumes can be in flight) |
| C→S | `media-state` | `micOn, camOn` | Send after producing and on every toggle |
| S→C | `peer-media-state` | `peerId, micOn, camOn` | Drives the remote tiles' muted / camera-off indicators |
| C→S | `chat-message` | `ciphertext` | `base64(IV‖AES-GCM(roomKey, text))`, ≤ 8192 chars |
| S→C | `chat-received` | `fromPeerId, ciphertext` | Decrypt with the room key |
| C→S | `key-exchange` | `targetPeerId, encryptedRoomKey` | Relayed opaquely, ≤ 1024 chars |
| S→C | `key-exchange-received` | `fromPeerId, encryptedRoomKey` | Unwrap with the sender's public key from your own peer list |
| S→C | `peer-left` | `peerId` | |
| S→C | `join-error` | `reason` | The server then disconnects the socket |

Removed: `request-key`, `key-requested`.

Heartbeat is handled by Socket.IO. Auto-reconnect is disabled in the client (a reconnect would be a new peer without room state).

## Frontend obligations

- Register persistent handlers before `join-room`; create `waitFor()` promises before sending the request they wait on.
- Treat unknown server message types as ignorable (forward compatibility).
- On a breaking contract change announced by the backend: update `src/types.ts`, this file, and the code in one change.

## Target contract (report §5.4, not implemented; backend ADR-0003: Socket.IO adopted, event renaming pending)

`room:join {roomId, token, password?}`, `room:joined`, `transport:create|created|connect`, `producer:create|new`, `consumer:create|created`, `room:leave`, `room:end`, chat events. **Whether this replaces the current vocabulary is an open decision owned by the backend**; don't pre-implement it.
