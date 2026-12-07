import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { Request, Response } from 'express';
import { parseByteRange } from './byteRange';
import { storedFilePath } from './storedPath';
import logger from './logger';

const AUDIO_CONTENT_TYPES: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

export async function streamAudioFile(req: Request, res: Response, asset: { id: string; filePath: string }) {
  const { id } = asset;
  // Check the file exists (normalize path for cross-platform compatibility)
  const audioPath = storedFilePath(asset.filePath);
  const stat = await fs.promises.stat(audioPath).catch(() => null);
  if (!stat?.isFile()) {
    return res.status(404).json({
      error: 'Not Found',
      message: 'Asset file not found on server',
    });
  }

  const audioContentType = AUDIO_CONTENT_TYPES[path.extname(audioPath).toLowerCase()];
  if (!audioContentType) {
    // Only the three validated extensions are ever stored as AUDIO. Anything
    // else means the row and the file disagree, and it is not served.
    logger.error('Audio asset has an unexpected extension', { assetId: id, filePath: asset.filePath });
    return res.status(404).json({ error: 'Not Found', message: 'Audio asset not found' });
  }

  // A browser plays a track by asking for byte ranges as it goes, and asks
  // again from wherever someone seeks to.
  const fileSize = stat.size;
  const range = parseByteRange(req.headers.range, fileSize);
  if (range.kind === 'unsatisfiable') {
    res.set('Content-Range', `bytes */${fileSize}`);
    return res.status(416).json({
      error: 'Range Not Satisfiable',
      message: 'The requested range is outside the file.',
    });
  }

  const partial = range.kind === 'partial';
  const start = partial ? range.start : 0;
  const end = partial ? range.end : fileSize - 1;
  const head: Record<string, string | number> = {
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Content-Type': audioContentType,
    'X-Content-Type-Options': 'nosniff',
  };
  if (partial) head['Content-Range'] = `bytes ${start}-${end}/${fileSize}`;
  res.writeHead(partial ? 206 : 200, head);
  if (req.method === 'HEAD' || fileSize === 0) {
    res.end();
    return;
  }

  // pipeline closes the file when the listener goes away, as a browser does
  // on every seek or change of track, and hands a read error to the
  // callback. With .pipe() the file stayed open and the error was thrown.
  pipeline(fs.createReadStream(audioPath, { start, end }), res, (error) => {
    if (!error) return;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ECONNRESET' || code === 'EPIPE') return;
    logger.error('Error streaming audio', { err: error, assetId: id });
  });
  return;
}
