const KEY_ALGORITHM = "AES-GCM"
const IV_LENGTH = 12

export async function generateRoomKey(): Promise<CryptoKey> {
    return crypto.subtle.generateKey(
        { name: KEY_ALGORITHM, length: 256 },
        true,
        ["encrypt", "decrypt"]
    )
}

export async function exportKey(key: CryptoKey): Promise<ArrayBuffer> {
    return crypto.subtle.exportKey("raw", key)
}

/**
 * Short code derived from the room key. Participants compare it out of band
 * (e.g. read it aloud): matching codes prove nobody, including the server,
 * swapped the key during the exchange.
 */
export async function keyFingerprint(key: CryptoKey): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await exportKey(key)))
    const hex = Array.from(digest.slice(0, 8), b => b.toString(16).padStart(2, "0")).join("").toUpperCase()
    return hex.match(/.{4}/g)!.join(" ")
}

export async function importRoomKey(rawKey: ArrayBuffer): Promise<CryptoKey> {
    return crypto.subtle.importKey(
        "raw", rawKey,
        { name: KEY_ALGORITHM },
        false,
        ["encrypt", "decrypt"]
    )
}

export async function encryptPacket(key: CryptoKey, data: ArrayBuffer): Promise<ArrayBuffer> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    const ciphertext = await crypto.subtle.encrypt({ name: KEY_ALGORITHM, iv }, key, data)
    const result = new Uint8Array(IV_LENGTH + ciphertext.byteLength)
    result.set(iv, 0)
    result.set(new Uint8Array(ciphertext), IV_LENGTH)
    return result.buffer
}

export async function decryptPacket(key: CryptoKey, data: ArrayBuffer): Promise<ArrayBuffer> {
    const iv = data.slice(0, IV_LENGTH)
    const ciphertext = data.slice(IV_LENGTH)
    return crypto.subtle.decrypt({ name: KEY_ALGORITHM, iv }, key, ciphertext)
}