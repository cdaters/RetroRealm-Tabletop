import type { Response } from 'express';
import path from 'node:path';
import { SERVER_BUILT_PATH } from './fileUtils';

/**
 * The Content-Type a map or token image is served with, keyed on its stored
 * extension. A PDF is listed so a map stored as one before PDF maps were
 * refused is still served; both are safe to send with an explicit type. Anything not in this table is served
 * as bytes to download, so a file that reached disk under a name it should not
 * have is never handed to the browser as a page or a script.
 */
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.pdf': 'application/pdf',
};

/**
 * Send an image asset with an explicit, safe Content-Type. Express would
 * otherwise pick the type from the file extension, and the extension is not
 * trusted: the upload path stores whatever name the client sent. A known image
 * extension is served as that image; anything else goes out as
 * `application/octet-stream`, which the browser downloads rather than renders.
 * `nosniff` stops the browser second-guessing either way.
 */
export function sendImageAsset(res: Response, filePath: string): void {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = IMAGE_CONTENT_TYPES[ext] ?? 'application/octet-stream';
  res.sendFile(filePath, {
    ...SERVER_BUILT_PATH,
    headers: {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
