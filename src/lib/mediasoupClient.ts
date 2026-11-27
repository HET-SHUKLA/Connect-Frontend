import { Device } from "mediasoup-client"
import type { Transport, Consumer, Producer } from "mediasoup-client/types"
import type { TransportCreatedMessage } from "../types"
import { exportKey } from "./crypto"

let device: Device | null = null
let sendTransport: Transport | null = null
let recvTransport: Transport | null = null
let e2eeWorker: Worker | null = null

const producers: Map<string, Producer> = new Map()

// ─── E2EE support detection ───────────────────────────────────────────────
// Standard API (Chrome 141+, Safari, Firefox) or the older Chrome API.
const hasScriptTransform = typeof (globalThis as any).RTCRtpScriptTransform !== "undefined"
const hasLegacyStreams = typeof RTCRtpSender !== "undefined"
    && "createEncodedStreams" in RTCRtpSender.prototype

export function isE2eeSupported(): boolean {
    return typeof crypto !== "undefined" && !!crypto.subtle && (hasScriptTransform || hasLegacyStreams)
}

// ─── E2EE worker ──────────────────────────────────────────────────────────
export interface E2eeWorkerEvent {
    operation: "encrypt" | "decrypt"
    reason: string
    count: number
}

let e2eeListener: ((e: E2eeWorkerEvent) => void) | null = null

let connectionListener: ((direction: "send" | "receive", state: string) => void) | null = null

/** Be told when a media transport changes state (e.g. "failed" = packets cannot reach the server). */
export function onConnectionState(cb: typeof connectionListener) {
    connectionListener = cb
}

/** Be told when the worker drops frames (no key, bad key, tampering). */
export function onE2eeEvent(cb: ((e: E2eeWorkerEvent) => void) | null) {
    e2eeListener = cb
}

/**
 * Start the frame-encryption worker and resolve once it holds the room key.
 * Nothing may be produced or consumed before this resolves.
 */
export function initE2eeWorker(roomKey: CryptoKey): Promise<void> {
    e2eeWorker?.terminate()
    const worker = new Worker(`${import.meta.env.BASE_URL}e2eeWorker.js`)
    e2eeWorker = worker

    return new Promise<void>((resolve, reject) => {
        worker.onerror = () => reject(new Error("Encryption worker failed to start"))
        worker.onmessage = (event: MessageEvent) => {
            const msg = event.data
            if (msg.type === "key-ready") resolve()
            else if (msg.type === "key-error") reject(new Error("Encryption key was rejected"))
            else if (msg.type === "frame-dropped") { console.warn("[e2ee] dropped frames", msg); e2eeListener?.(msg) }
            else if (msg.type === "frame-flow") console.info(`[e2ee] first ${msg.operation} frame processed`)
        }
        exportKey(roomKey)
            .then(rawKey => worker.postMessage({ type: "set-key", rawKey }, [rawKey]))
            .catch(reject)
    })
}

// ─── Mute controls ────────────────────────────────────────────────────────
export function toggleMic(enabled: boolean) {
    const p = producers.get("audio")
    if (!p) return
    enabled ? p.resume() : p.pause()
}

export function toggleCamera(enabled: boolean) {
    const p = producers.get("video")
    if (!p) return
    enabled ? p.resume() : p.pause()
}

// ─── Replace track (device switching) ────────────────────────────────────
export async function replaceTrack(kind: "audio" | "video", newTrack: MediaStreamTrack) {
    const p = producers.get(kind)
    if (!p) return
    await p.replaceTrack({ track: newTrack })
}

// ─── Transforms ───────────────────────────────────────────────────────────
// Called by mediasoup-client right after the sender/receiver is created and
// before negotiation, so no frame can leave or arrive un-transformed.
// Throwing makes produce()/consume() fail: no E2EE ⇒ no media (fail closed).
function attachTransform(endpoint: RTCRtpSender | RTCRtpReceiver, operation: "encrypt" | "decrypt") {
    if (!e2eeWorker) throw new Error("E2EE worker is not running")

    if (hasScriptTransform) {
        const Transform = (globalThis as any).RTCRtpScriptTransform
        ;(endpoint as any).transform = new Transform(e2eeWorker, { operation })
    } else if (hasLegacyStreams) {
        const { readable, writable } = (endpoint as any).createEncodedStreams()
        e2eeWorker.postMessage({ type: "legacy-streams", operation, readable, writable }, [readable, writable])
    } else {
        throw new Error("This browser cannot encrypt media end-to-end")
    }
}

// ─── waitFor ──────────────────────────────────────────────────────────────
type Resolver = { match?: (msg: any) => boolean; resolve: (msg: any) => void }
const resolvers: Map<string, Resolver[]> = new Map()

export function resolveMessage(type: string, msg: any) {
    const waiting = resolvers.get(type)
    if (!waiting) return
    const idx = waiting.findIndex(w => !w.match || w.match(msg))
    if (idx === -1) return
    const [entry] = waiting.splice(idx, 1)
    entry.resolve(msg)
}

/** Resolve with the next `type` message (optionally the next one passing `match`). */
export function waitFor(type: string, match?: (msg: any) => boolean): Promise<any> {
    return new Promise(resolve => {
        const existing = resolvers.get(type) ?? []
        resolvers.set(type, [...existing, { match, resolve }])
    })
}

export function resetState() {
    device = null
    sendTransport?.close()
    recvTransport?.close()
    sendTransport = null
    recvTransport = null
    e2eeWorker?.terminate()
    e2eeWorker = null
    e2eeListener = null
    producers.clear()
    resolvers.clear()
}

// ─── Device ───────────────────────────────────────────────────────────────
export async function initDevice(rtpCapabilities: any) {
    device = new Device()
    await device.load({ routerRtpCapabilities: rtpCapabilities })
}

// ─── Transports ───────────────────────────────────────────────────────────
export function setupTransport(
    message: TransportCreatedMessage,
    sendFn: (msg: any) => void,
    roomId: string
): Transport {
    if (!device) throw new Error("Device not initialized")

    const options = {
        id: message.id, iceParameters: message.iceParameters,
        iceCandidates: message.iceCandidates, dtlsParameters: message.dtlsParameters,
        iceServers: message.iceServers,
        // The older Chrome API must be enabled when the connection is created
        additionalSettings: hasScriptTransform ? {} : { encodedInsertableStreams: true },
    } as any

    const transport = message.direction === "send"
        ? device.createSendTransport(options)
        : device.createRecvTransport(options)

    transport.on("connectionstatechange", (state) => {
        console.info(`[media] ${message.direction} transport ${state}`)
        connectionListener?.(message.direction, state)
    })

    transport.on("connect", ({ dtlsParameters }, callback, errback) => {
        try { sendFn({ type: "connect-transport", transportId: transport.id, dtlsParameters }); callback() }
        catch (err) { errback(err as Error) }
    })

    if (message.direction === "send") {
        transport.on("produce", ({ kind, rtpParameters }, callback, errback) => {
            try {
                const created = waitFor("produce-created")
                sendFn({ type: "produce", roomId, kind, rtpParameters })
                created.then(msg => callback({ id: msg.producerId }))
            } catch (err) { errback(err as Error) }
        })
        sendTransport = transport
    } else {
        recvTransport = transport
    }

    return transport
}

// ─── Produce ──────────────────────────────────────────────────────────────
async function produceOne(track: MediaStreamTrack) {
    if (!sendTransport) throw new Error("No send transport")
    const producer = await sendTransport.produce({
        track,
        onRtpSender: (sender) => attachTransform(sender, "encrypt"),
    })
    producers.set(track.kind, producer)
    return producer
}

export async function produceStream(stream: MediaStream) {
    const vt = stream.getVideoTracks()[0]
    const at = stream.getAudioTracks()[0]
    if (vt) await produceOne(vt)
    if (at) await produceOne(at)
}

// Called when a track type that wasn't produced initially becomes available.
export async function produceTrack(track: MediaStreamTrack) {
    const existing = producers.get(track.kind)
    if (existing) {
        await existing.replaceTrack({ track })
        existing.resume()
        return
    }
    await produceOne(track)
}

// ─── Consume ──────────────────────────────────────────────────────────────
export async function consumeProducer(
    producerId: string,
    roomId: string,
    sendFn: (msg: any) => void
): Promise<Consumer> {
    if (!device || !recvTransport) throw new Error("Not ready to consume")

    const created = waitFor("consumer-created", m => m.producerId === producerId)
    sendFn({ type: "consume", roomId, producerId, rtpCapabilities: device.rtpCapabilities })
    const msg = await created

    const consumer = await recvTransport.consume({
        id: msg.consumerId, producerId: msg.producerId,
        kind: msg.kind, rtpParameters: msg.rtpParameters,
        onRtpReceiver: (receiver) => attachTransform(receiver, "decrypt"),
    })

    await consumer.resume()
    return consumer
}
