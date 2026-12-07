import { openRegularFile } from '../utils/zipWriter';
import type { Asset, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { MAX_ASSET_NAME_LENGTH } from '../validators/assets';
import { getFilePath, generateUniqueFilename, ensureDirectory } from '../utils/fileUtils';
import { openPicture } from '../utils/sharpInput';
import { storedFilePath } from '../utils/storedPath';
import { canReadAsset } from './permissions';
import { CollectionError } from './roomCollectionDocuments';

const maxBytes = 150_000;
const formats = ['png', 'jpeg', 'webp', 'gif'] as const;
export const artworkRecord = z.strictObject({
  id: z.uuid(), type: z.enum(['MAP','TOKEN']), name: z.string().trim().min(1).max(MAX_ASSET_NAME_LENGTH),
  format: z.enum(formats), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  bytes: z.base64().min(4).max(4 * Math.ceil(maxBytes / 3)),
});
type Picture = z.infer<typeof artworkRecord>;
export type PictureRefs = Map<string, Picture['type']>;
type Tx = Prisma.TransactionClient;
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');

async function formatOf(bytes: Buffer) {
  try {
    const picture = await openPicture(bytes, { limitInputPixels: 36_000_000 });
    const { format, pages } = await picture.metadata();
    if ((pages ?? 1) === 1 && formats.some(value => value === format)) return format as Picture['format'];
  } catch { /* Report one collection error for unreadable or oversized pictures. */ }
  throw new CollectionError('Choose a single-frame PNG, JPEG, WebP or GIF of at most 36 megapixels.');
}

async function readArt(asset: Asset) {
  if ((asset.type !== 'MAP' && asset.type !== 'TOKEN') || asset.fileSize > maxBytes)
    throw new CollectionError('Choose artwork of at most 150 KB per image for this room package.');
  const input = await openRegularFile(storedFilePath(asset.filePath));
  if (!input) throw new CollectionError('A linked file is unavailable.');
  const { handle: file, stats } = input;
  try {
    if (stats.size > maxBytes) throw new CollectionError('This picture exceeds the room package limit.');
    const bytes = Buffer.alloc(stats.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new CollectionError('A linked picture changed during export.');
      offset += bytesRead;
    }
    if ((await file.stat()).size !== bytes.length) throw new CollectionError('A linked picture changed during export.');
    return artworkRecord.parse({ id:asset.id, type:asset.type, name:asset.name, format:await formatOf(bytes), sha256:hash(bytes), bytes:bytes.toString('base64') });
  } finally { await file.close(); }
}

export async function exportRoomArtwork(tx: Tx, refs: PictureRefs, userId: string, admin: boolean) {
  const pictures: Picture[] = [];
  let size = 0;
  for (const [id,type] of refs) {
    const asset = await tx.asset.findUnique({where:{id}});
    if (asset?.type !== type || !await canReadAsset(asset,userId,admin)) throw new CollectionError('A linked picture is unavailable for export.');
    const picture = await readArt(asset);
    size += picture.bytes.length;
    if (size > 256000) throw new CollectionError('Choose fewer pictures to fit the 256 KB collection limit.');
    pictures.push(picture);
  }
  return pictures;
}

export async function reviewRoomArtwork(tx: Tx, id: string, picture: Picture, userId: string, admin: boolean) {
  const bytes = Buffer.from(picture.bytes,'base64');
  if (bytes.length > maxBytes || hash(bytes) !== picture.sha256 || await formatOf(bytes) !== picture.format)
    throw new CollectionError('The declared artwork format or checksum does not match the picture.');
  const existing = await tx.asset.findUnique({where:{id}});
  if (!existing) return { status: 'new' } as const;
  if (existing.type === picture.type && await canReadAsset(existing,userId,admin)) {
    try {
      if ((await readArt(existing)).sha256 === picture.sha256) {
        if (existing.name === picture.name) return { status: 'installed' } as const;
        return { status: 'conflict', installedName: existing.name } as const;
      }
    } catch { /* The installed picture cannot be verified. */ }
  }
  return { status: 'conflict' } as const;
}

export async function importRoomArtwork(tx: Tx, id: string, picture: Picture, userId: string, created: string[]) {
  const bytes = Buffer.from(picture.bytes,'base64');
  const dir = getFilePath(picture.type,'GLOBAL');
  await ensureDirectory(dir);
  const filename = generateUniqueFilename('picture.'+picture.format);
  const filePath = path.join(dir,filename);
  const file = await fs.open(filePath,'wx');
  created.push(filePath);
  try { await file.writeFile(bytes); } finally { await file.close(); }
  await tx.asset.create({data:{id, type:picture.type, scope:'USER', uploadedById:userId, name:picture.name, filename,
    originalName:picture.name+'.'+picture.format, filePath, mimeType:'image/'+picture.format, fileSize:bytes.length, tags:[]}});
}
