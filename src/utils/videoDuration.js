const fs = require('fs/promises')

// Length in seconds of an MP4 / MOV file, read from its "moov > mvhd" header (no extra package needed);
// null when the file has no readable header (e.g. WEBM or a damaged file)
const readVideoDuration = async (filePath) => {
    const handle = await fs.open(filePath, 'r')
    try {
        const { size } = await handle.stat()
        const header = Buffer.alloc(16)

        // Finds a box (4-byte size + 4-letter type) between start and end; returns where its content starts / ends
        const findBox = async (start, end, type) => {
            let position = start
            while (position + 8 <= end) {
                const { bytesRead } = await handle.read(header, 0, 16, position)
                if (bytesRead < 8) return null
                let boxSize = header.readUInt32BE(0)
                let headerSize = 8
                if (boxSize === 1) {
                    if (bytesRead < 16) return null
                    boxSize = Number(header.readBigUInt64BE(8))
                    headerSize = 16
                } else if (boxSize === 0) {
                    boxSize = end - position
                }
                if (boxSize < headerSize) return null
                if (header.toString('ascii', 4, 8) === type) return { start: position + headerSize, end: Math.min(position + boxSize, end) }
                position += boxSize
            }
            return null
        }

        const moov = await findBox(0, size, 'moov')
        const mvhd = moov && await findBox(moov.start, moov.end, 'mvhd')
        if (!mvhd) return null

        const box = Buffer.alloc(32)
        const { bytesRead } = await handle.read(box, 0, 32, mvhd.start)
        // Version 0: 32-bit times; version 1: 64-bit times
        const version1 = box[0] === 1
        if (bytesRead < (version1 ? 32 : 20)) return null
        const timescale = version1 ? box.readUInt32BE(20) : box.readUInt32BE(12)
        const duration = version1 ? Number(box.readBigUInt64BE(24)) : box.readUInt32BE(16)
        return timescale ? duration / timescale : null
    } finally {
        await handle.close()
    }
}

module.exports = { readVideoDuration }
