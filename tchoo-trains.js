// Client for the encrypted https://api.tchoo.net/trains feed (no npm dependency).
// Payload format: 16 ASCII bytes used as IV, then AES-256-CBC ciphertext of a gzipped JSON document.
// The key is SHA-256(KEY_SEED + timeSlot) (string concatenation), where the time slot
// changes every 5 minutes.
import { createHash, createDecipheriv } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const TRAINS_URL = 'https://api.tchoo.net/trains'
const KEY_ROTATION_SECONDS = 300
const IV_LENGTH = 16
// Public constant shipped in the tchoo.net front-end bundle.
const KEY_SEED = 'b5611e01f4e73fd4e75b92d79ddcf4f6ef5389430f796a6864655c9ad9ba85ee'

export const timeSlot = (now = Date.now()) => Math.floor(now / 1000 / KEY_ROTATION_SECONDS)

export const keyFor = (seed, slot) => createHash('sha256').update(`${seed}${slot}`, 'utf8').digest()

/** Decrypts and parses a payload. Throws if the key is wrong (bad padding or invalid gzip). */
export const decryptPayload = (payload, key) => {
    const decipher = createDecipheriv('aes-256-cbc', key, payload.subarray(0, IV_LENGTH))
    const compressed = Buffer.concat([decipher.update(payload.subarray(IV_LENGTH)), decipher.final()])
    return JSON.parse(gunzipSync(compressed).toString('utf8'))
}

// The payload may have been encrypted during the previous slot, so try both.
export const decryptWithRotatingKey = (payload, seed = KEY_SEED, now = Date.now()) => {
    const slot = timeSlot(now)
    try {
        return decryptPayload(payload, keyFor(seed, slot))
    } catch {
        return decryptPayload(payload, keyFor(seed, slot - 1))
    }
}

export const fetchTrains = async ({url = TRAINS_URL} = {}) => {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Download failed for ${url}: HTTP ${response.status}`)
    return decryptWithRotatingKey(Buffer.from(await response.arrayBuffer()))
}

/** Live train positions indexed by train number: {[number]: {lat, long}}. */
export const trainPositions = () => fetchTrains().then(({features = []}) => features
    .map(({geometry, properties}) => ({number: parseInt(properties?.numero), coordinates: geometry?.coordinates}))
    .filter(({number, coordinates}) => !isNaN(number) && Array.isArray(coordinates))
    .reduce((acc, {number, coordinates: [long, lat]}) => Object.assign(acc, {[number]: {lat, long}}), {}))
