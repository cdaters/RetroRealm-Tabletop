import { open } from 'node:fs/promises';

/** Read bounded RIFF chunk headers. Trust only uncompressed, internally consistent PCM data. */
export async function waveDurationMs(path: string): Promise<number | null> {
  const file = await open(path, 'r');
  try {
    const size = (await file.stat()).size;
    const header = Buffer.alloc(24);
    async function read(position: number, length: number) {
      return (await file.read(header, 0, length, position)).bytesRead === length;
    }
    if (!await read(0, 12) || header.toString('ascii',0,4) !== 'RIFF' || header.toString('ascii',8,12) !== 'WAVE') return null;
    const end = header.readUInt32LE(4) + 8;
    if (end > size) return null;
    let bytesPerSecond = 0, alignment = 0, position = 12;
    for (let chunks = 0; chunks < 128 && position + 8 <= end; chunks++) {
      if (!await read(position, 8)) return null;
      const kind = header.toString('ascii',0,4), length = header.readUInt32LE(4);
      position += 8;
      if (position + length > end) return null;
      if (kind === 'fmt ') {
        if (length < 16 || !await read(position, 16) || header.readUInt16LE(0) !== 1) return null;
        const channels = header.readUInt16LE(2), rate = header.readUInt32LE(4), bits = header.readUInt16LE(14);
        alignment = header.readUInt16LE(12); bytesPerSecond = header.readUInt32LE(8);
        if (!alignment || !rate || !channels || ![8,16,24,32].includes(bits) ||
            alignment !== channels * bits / 8 || bytesPerSecond !== rate * alignment) return null;
      }
      if (kind === 'data' && bytesPerSecond && length && length % alignment === 0) return Math.ceil(length * 1000 / bytesPerSecond);
      position += length + length % 2;
    }
    return null;
  } finally { await file.close(); }
}
