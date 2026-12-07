import { openRegularFile } from '../utils/zipWriter';
import type { Asset, Prisma } from '@prisma/client';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { CreateDocumentSchema, TYPED_DOCUMENT_MIME } from '../validators/documents';
import { ensureDirectory, generateUniqueFilename, getFilePath } from '../utils/fileUtils';
import { storedFilePath } from '../utils/storedPath';
import { isPlainTextBuffer } from '../utils/textFile';
import { canReadAsset } from './permissions';
import { assetIdsNamedInBytes } from './sharedDocumentPictures';

export class CollectionError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

const maxBytes = 128_000;
export const portableDocument = CreateDocumentSchema.pick({ name: true, description: true, format: true, content: true }).strict()
  .extend({ id: z.uuid() }).refine(doc => {
    const bytes = Buffer.from(doc.content, 'utf8');
    return bytes.length <= maxBytes && !assetIdsNamedInBytes(bytes).size && !doc.content.includes('/api/assets/');
  }, 'Choose a text or Markdown document of at most 128 KB without linked library assets.');
type Document = z.infer<typeof portableDocument>;

async function readDocument(asset: Asset): Promise<Document> {
  const format = path.extname(asset.filename).slice(1).toLowerCase();
  if (asset.type !== 'DOCUMENT' || (format !== 'md' && format !== 'txt') || asset.fileSize > maxBytes)
    throw new CollectionError('Choose text or Markdown documents of at most 128 KB.');
  const input = await openRegularFile(storedFilePath(asset.filePath));
  if (!input) throw new CollectionError('A linked file is unavailable.');
  const { handle: file, stats } = input;
  try {
    const size = stats.size;
    if (size > maxBytes) throw new CollectionError('A linked document exceeds 128 KB.');
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(bytes, offset, size - offset, offset);
      if (!bytesRead) throw new CollectionError('A linked document changed during export. Review the file again.');
      offset += bytesRead;
    }
    if (!isPlainTextBuffer(bytes)) throw new CollectionError('A linked document could not be read as text.');
    return portableDocument.parse({ id: asset.id, name: asset.name, description: asset.description ?? undefined,
      format, content: bytes.toString('utf8') });
  } finally { await file.close(); }
}

export async function exportRoomDocuments(tx: Prisma.TransactionClient, ids: string[], userId: string, admin: boolean) {
  const documents: Document[] = [];
  let bytes = 0;
  for (const id of new Set(ids)) {
    const asset = await tx.asset.findUnique({ where: { id } });
    if (!asset || !await canReadAsset(asset, userId, admin)) throw new CollectionError('A linked document is unavailable.');
    const document = await readDocument(asset);
    bytes += Buffer.byteLength(document.content);
    if (bytes > 256_000) throw new CollectionError('Select fewer documents to fit the 256 KB package limit.');
    documents.push(document);
  }
  return documents;
}

export async function reviewRoomDocument(tx: Prisma.TransactionClient, id: string, incoming: Document, userId: string, admin: boolean) {
  const existing = await tx.asset.findUnique({ where: { id } });
  if (!existing) return 'new';
  if (!await canReadAsset(existing, userId, admin)) return 'conflict';
  try {
    const local = await readDocument(existing);
    return local.name === incoming.name && local.content === incoming.content && local.format === incoming.format &&
      local.description === incoming.description ? 'installed' : 'conflict';
  } catch { return 'conflict'; }
}

// A room points to the GM's personal asset. A CampaignDocument link would
// disclose the entire document to players, even before the room is revealed.
export async function importRoomDocument(tx: Prisma.TransactionClient, id: string, doc: Document, userId: string, created: string[]) {
  const dir = getFilePath('DOCUMENT', 'GLOBAL');
  await ensureDirectory(dir);
  const filename = generateUniqueFilename('document.' + doc.format);
  const filePath = path.join(dir, filename);
  const file = await fs.open(filePath, 'wx');
  created.push(filePath);
  try { await file.writeFile(doc.content, 'utf8'); } finally { await file.close(); }
  await tx.asset.create({ data: { id, type: 'DOCUMENT', scope: 'USER', uploadedById: userId, filename, filePath,
    originalName: doc.name + '.' + doc.format, mimeType: TYPED_DOCUMENT_MIME[doc.format], name: doc.name,
    description: doc.description ?? null, tags: [], fileSize: Buffer.byteLength(doc.content), picturesReadAt: new Date() } });
}
