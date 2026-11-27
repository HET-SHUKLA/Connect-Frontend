// E2EE frame transform, loaded as a classic Worker (no imports).
//
// Frame layout:  [clear header][12-byte IV][AES-GCM ciphertext + 16-byte tag]
//
// The first bytes of each encoded frame stay in clear (and are authenticated
// as AES-GCM additional data) because the SFU parses them, e.g. to recognise
// VP8 key frames. Everything else is encrypted with the room key.
//
// FAIL CLOSED: a frame is only forwarded if it was encrypted / successfully
// decrypted. With no key, or on any error, the frame is dropped.

const IV_LENGTH = 12
const TAG_LENGTH = 16
const REPORT_INTERVAL_MS = 3000

let roomKey = null
const dropped = { encrypt: 0, decrypt: 0 }
const flowing = { encrypt: false, decrypt: false }

function noteFlow(operation) {
    if (flowing[operation]) return
    flowing[operation] = true
    self.postMessage({ type: 'frame-flow', operation })
}
const lastReport = { encrypt: 0, decrypt: 0 }

function clearHeaderLength(frame) {
    if (frame.type === 'key') return 10    // VP8 key frame header
    if (frame.type === 'delta') return 3   // VP8 delta frame header
    return 1                               // audio (Opus TOC byte)
}

function reportDrop(operation, reason) {
    dropped[operation]++
    const now = Date.now()
    if (now - lastReport[operation] < REPORT_INTERVAL_MS) return
    lastReport[operation] = now
    self.postMessage({ type: 'frame-dropped', operation, reason, count: dropped[operation] })
}

async function encryptFrame(frame, controller) {
    if (!roomKey) return reportDrop('encrypt', 'no-key')
    try {
        const data = new Uint8Array(frame.data)
        const headerLength = Math.min(clearHeaderLength(frame), data.byteLength)
        const header = data.subarray(0, headerLength)
        const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
        const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
            { name: 'AES-GCM', iv, additionalData: header },
            roomKey,
            data.subarray(headerLength)
        ))
        const out = new Uint8Array(headerLength + IV_LENGTH + ciphertext.byteLength)
        out.set(header, 0)
        out.set(iv, headerLength)
        out.set(ciphertext, headerLength + IV_LENGTH)
        frame.data = out.buffer
        controller.enqueue(frame)
        noteFlow('encrypt')
    } catch {
        reportDrop('encrypt', 'error')
    }
}

async function decryptFrame(frame, controller) {
    if (!roomKey) return reportDrop('decrypt', 'no-key')
    try {
        const data = new Uint8Array(frame.data)
        const headerLength = Math.min(clearHeaderLength(frame), data.byteLength)
        if (data.byteLength < headerLength + IV_LENGTH + TAG_LENGTH) {
            return reportDrop('decrypt', 'malformed')
        }
        const header = data.subarray(0, headerLength)
        const iv = data.subarray(headerLength, headerLength + IV_LENGTH)
        const ciphertext = data.subarray(headerLength + IV_LENGTH)
        const plaintext = new Uint8Array(await crypto.subtle.decrypt(
            { name: 'AES-GCM', iv, additionalData: header },
            roomKey,
            ciphertext
        ))
        const out = new Uint8Array(headerLength + plaintext.byteLength)
        out.set(header, 0)
        out.set(plaintext, headerLength)
        frame.data = out.buffer
        controller.enqueue(frame)
        noteFlow('decrypt')
    } catch {
        reportDrop('decrypt', 'bad-key-or-tampered')
    }
}

function pipe(operation, readable, writable) {
    const transform = operation === 'encrypt' ? encryptFrame : decryptFrame
    readable
        .pipeThrough(new TransformStream({ transform }))
        .pipeTo(writable)
        .catch(() => { /* stream closed with the peer connection */ })
}

self.onmessage = async (event) => {
    const msg = event.data
    if (msg.type === 'set-key') {
        try {
            roomKey = await crypto.subtle.importKey(
                'raw', msg.rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']
            )
            self.postMessage({ type: 'key-ready' })
        } catch {
            roomKey = null
            self.postMessage({ type: 'key-error' })
        }
    } else if (msg.type === 'legacy-streams') {
        // Chrome without RTCRtpScriptTransform: streams from createEncodedStreams()
        pipe(msg.operation, msg.readable, msg.writable)
    }
}

// RTCRtpScriptTransform (Chrome 141+, Safari, Firefox)
self.onrtctransform = (event) => {
    const { readable, writable, options } = event.transformer
    pipe(options.operation, readable, writable)
}
