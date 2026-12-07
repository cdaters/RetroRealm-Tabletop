import { createHash, randomUUID } from 'node:crypto';
import { open } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { prisma } from '../../config/database';
import { createContentRegistry } from './contentRegistry';
import { contentManifestSchema, contentPackSchema, type ContentManifest, type ContentPack } from './contentSchema';

const limit = 2 * 1024 * 1024;
export class LibraryRefusal extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function inspect(input: unknown, revision: string, managed: boolean) {
  const manifest = contentManifestSchema.parse(input);
  return { manifest, revision, managed, registry: createContentRegistry(manifest) };
}
const empty = inspect({ schemaVersion: 1, packs: [], personal: [] }, 'empty', false);
type Library = typeof empty;
let cached: { key: string; library: Library } | undefined;

/** Read the small generation marker first. Multiple servers see the same
 * committed change without polling or parsing the whole catalog per search. */
export async function readLibrary(db: Pick<typeof prisma, 'shadowdarkLibrary'> = prisma): Promise<Library> {
  const head = await db.shadowdarkLibrary.findUnique({ where: { id: 1 }, select: { revision: true } });
  if (head) {
    if (cached?.key === head.revision) return cached.library;
    const row = await db.shadowdarkLibrary.findUniqueOrThrow({ where: { id: 1 } });
    const library = inspect(row.manifest, row.revision, true);
    cached = { key: row.revision, library };
    return library;
  }
  const path = process.env.SHADOWDARK_CONTENT_MANIFEST;
  if (!path) return empty;
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > limit) throw new Error('Invalid operator manifest');
    const key = JSON.stringify([path, stat.ino, stat.ctimeMs, stat.size]);
    if (cached?.key === key) return cached.library;
    const buffer = Buffer.alloc(stat.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== stat.size) throw new Error('Operator manifest changed');
    const bytes = buffer.subarray(0, bytesRead);
    const library = inspect(JSON.parse(bytes.toString('utf8')), createHash('sha256').update(bytes).digest('hex'), false);
    cached = { key, library };
    return library;
  } finally {
    await file.close();
  }
}

function validate(manifest: ContentManifest) {
  if (Buffer.byteLength(JSON.stringify(manifest)) > limit) throw new LibraryRefusal('The catalog exceeds 2 MiB.');
  try { createContentRegistry(manifest); }
  catch (cause) { throw new LibraryRefusal(cause instanceof Error ? cause.message : 'Invalid catalog'); }
}

export function describePack(pack: ContentPack) {
  return {
    id: pack.id, name: pack.name, version: pack.version, schemaVersion: pack.schemaVersion,
    attribution: pack.attribution, dependencies: pack.dependencies ?? [],
    count: pack.definitions.length + (pack.creatures?.length ?? 0) + (pack.magicItems?.length ?? 0),
    categories: [...new Set([...pack.definitions.map(item => item.category), ...(pack.creatures?.length ? ['creature'] : []), ...(pack.magicItems?.length ? ['magic-item'] : [])])].sort(),
  };
}

export function previewPack(manifest: ContentManifest, candidate: unknown) {
  const parsed = contentPackSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LibraryRefusal(`${issue.path.join('.')}: ${issue.message}`);
  }
  const pack = parsed.data;
  const old = manifest.packs.find(item => item.id === pack.id);
  if (old) {
    if (isDeepStrictEqual(old, pack)) throw new LibraryRefusal('This exact pack is already installed.', 409);
    if (pack.version <= old.version) throw new LibraryRefusal('An update needs a newer pack version.', 409);
    const revisions = new Map([...pack.definitions, ...(pack.creatures ?? []), ...(pack.magicItems ?? [])].map(item => [item.id, item]));
    for (const previous of [...old.definitions, ...(old.creatures ?? []), ...(old.magicItems ?? [])]) {
      const next = revisions.get(previous.id);
      if (!next) throw new LibraryRefusal(`Update must retain existing definition ${previous.id}.`);
      if (next.revision < previous.revision || (next.revision === previous.revision && !isDeepStrictEqual(previous, next))) {
        throw new LibraryRefusal(`Use a newer revision for ${previous.id}.`, 409);
      }
    }
  }
  // An operator file may reserve missing namespaces in its profiles. Installing
  // an unknown file under a reserved ID must still require a fresh sharing decision.
  const next = { ...manifest, ...(!old && {
    browserShareable: (manifest.browserShareable ?? []).filter(id => id !== pack.id),
    personal: manifest.personal.filter(id => id !== pack.id),
    campaigns: Object.fromEntries(Object.entries(manifest.campaigns ?? {}).map(([key, ids]) => [key, ids.filter(id => id !== pack.id)])),
  }), packs: [...manifest.packs.filter(item => item.id !== pack.id), pack] };
  validate(next);
  return { next, pack: describePack(pack), previousVersion: old?.version ?? null };
}

function toggle(ids: string[], id: string, enabled: boolean) {
  return enabled ? [...new Set([...ids, id])] : ids.filter(value => value !== id);
}

export function changePolicy(manifest: ContentManifest, id: string, shareable: boolean, personal: boolean) {
  if (!manifest.packs.some(pack => pack.id === id)) throw new LibraryRefusal('Unknown pack.');
  if (personal && !shareable) throw new LibraryRefusal('Personal and template choices require browser sharing.');
  return { ...manifest, browserShareable: toggle(manifest.browserShareable ?? [], id, shareable), personal: toggle(manifest.personal, id, personal) };
}

export function campaignSources(manifest: ContentManifest, campaign: string, ids: string[]) {
  const allowed = new Set(manifest.packs.filter(pack => manifest.browserShareable?.includes(pack.id)).map(pack => pack.id));
  if (new Set(ids).size !== ids.length || ids.some(id => !allowed.has(id))) throw new LibraryRefusal('Invalid source selection.');
  // Preserve operator-only entries in legacy profiles without disclosing them to GMs.
  const hidden = (manifest.campaigns?.[campaign] ?? []).filter(id => !allowed.has(id));
  return { ...manifest, campaigns: { ...manifest.campaigns, [campaign]: [...hidden, ...ids] } };
}

export function checkRevision(library: Library, expected: string) {
  if (library.revision !== expected) throw new LibraryRefusal('The library changed. Reload and review your change again.', 409);
}

export async function saveLibrary(current: Library, manifest: ContentManifest) {
  validate(manifest);
  const data = { revision: randomUUID(), manifest };
  const result = current.managed
    ? await prisma.shadowdarkLibrary.updateMany({ where: { id: 1, revision: current.revision }, data })
    : await prisma.shadowdarkLibrary.createMany({ data: [{ id: 1, ...data }], skipDuplicates: true });
  if (result.count !== 1) throw new LibraryRefusal('Another editor changed the library. Reload and review again.', 409);
}
