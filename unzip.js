// Minimal ZIP archive reader built on node:zlib (no npm dependency).
// Supports stored (0) and deflated (8) entries, including ZIP64 archives.
import { Readable } from 'node:stream'
import { createInflateRaw } from 'node:zlib'

const END_OF_CENTRAL_DIRECTORY = 0x06054b50
const ZIP64_END_OF_CENTRAL_DIRECTORY = 0x06064b50
const ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR = 0x07064b50
const CENTRAL_DIRECTORY_HEADER = 0x02014b50
const LOCAL_FILE_HEADER = 0x04034b50
const ZIP64_EXTRA_FIELD = 0x0001
const MAX_UINT16 = 0xffff
const MAX_UINT32 = 0xffffffff

const findEndOfCentralDirectory = buffer => {
    // The record is 22 bytes, followed by a comment of at most 65535 bytes.
    const lowestOffset = Math.max(0, buffer.length - 22 - MAX_UINT16)
    for (let offset = buffer.length - 22; offset >= lowestOffset; offset--) {
        if (buffer.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) return offset
    }
    throw new Error('Invalid ZIP archive: end of central directory not found')
}

const readCentralDirectoryLocation = buffer => {
    const eocd = findEndOfCentralDirectory(buffer)
    const location = {
        entryCount: buffer.readUInt16LE(eocd + 10),
        offset: buffer.readUInt32LE(eocd + 16)
    }
    const isZip64 = location.entryCount === MAX_UINT16 || location.offset === MAX_UINT32
    if (!isZip64) return location

    const locator = eocd - 20
    if (locator < 0 || buffer.readUInt32LE(locator) !== ZIP64_END_OF_CENTRAL_DIRECTORY_LOCATOR) {
        throw new Error('Invalid ZIP64 archive: locator not found')
    }
    const zip64Eocd = Number(buffer.readBigUInt64LE(locator + 8))
    if (buffer.readUInt32LE(zip64Eocd) !== ZIP64_END_OF_CENTRAL_DIRECTORY) {
        throw new Error('Invalid ZIP64 archive: end of central directory not found')
    }
    return {
        entryCount: Number(buffer.readBigUInt64LE(zip64Eocd + 32)),
        offset: Number(buffer.readBigUInt64LE(zip64Eocd + 48))
    }
}

// Replaces 32-bit placeholder values with the 64-bit ones stored in the ZIP64 extra field.
const applyZip64Extra = (entry, extra) => {
    for (let offset = 0; offset + 4 <= extra.length;) {
        const headerId = extra.readUInt16LE(offset)
        const size = extra.readUInt16LE(offset + 2)
        if (headerId === ZIP64_EXTRA_FIELD) {
            let cursor = offset + 4
            for (const field of ['uncompressedSize', 'compressedSize', 'localHeaderOffset']) {
                if (entry[field] === MAX_UINT32) {
                    entry[field] = Number(extra.readBigUInt64LE(cursor))
                    cursor += 8
                }
            }
            return entry
        }
        offset += 4 + size
    }
    return entry
}

/** Lists the file entries (directories excluded) of a ZIP archive held in memory. */
export const zipEntries = buffer => {
    const {entryCount, offset: start} = readCentralDirectoryLocation(buffer)
    const entries = []
    let offset = start
    for (let i = 0; i < entryCount; i++) {
        if (buffer.readUInt32LE(offset) !== CENTRAL_DIRECTORY_HEADER) {
            throw new Error('Invalid ZIP archive: corrupted central directory')
        }
        const nameLength = buffer.readUInt16LE(offset + 28)
        const extraLength = buffer.readUInt16LE(offset + 30)
        const commentLength = buffer.readUInt16LE(offset + 32)
        const nameStart = offset + 46
        const entry = applyZip64Extra({
            fileName: buffer.toString('utf8', nameStart, nameStart + nameLength),
            method: buffer.readUInt16LE(offset + 10),
            compressedSize: buffer.readUInt32LE(offset + 20),
            uncompressedSize: buffer.readUInt32LE(offset + 24),
            localHeaderOffset: buffer.readUInt32LE(offset + 42)
        }, buffer.subarray(nameStart + nameLength, nameStart + nameLength + extraLength))
        if (!entry.fileName.endsWith('/')) entries.push(entry)
        offset = nameStart + nameLength + extraLength + commentLength
    }
    return entries
}

/** Returns a readable stream of the decompressed content of a ZIP entry. */
export const entryStream = (buffer, entry) => {
    const header = entry.localHeaderOffset
    if (buffer.readUInt32LE(header) !== LOCAL_FILE_HEADER) {
        throw new Error(`Invalid ZIP archive: bad local header for ${entry.fileName}`)
    }
    const dataStart = header + 30 + buffer.readUInt16LE(header + 26) + buffer.readUInt16LE(header + 28)
    const compressed = Readable.from([buffer.subarray(dataStart, dataStart + entry.compressedSize)])
    if (entry.method === 0) return compressed
    if (entry.method === 8) return compressed.pipe(createInflateRaw())
    throw new Error(`Unsupported ZIP compression method ${entry.method} for ${entry.fileName}`)
}
