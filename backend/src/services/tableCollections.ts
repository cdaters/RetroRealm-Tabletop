import { collectionMetadata as metadata, digest as hash } from './collectionFormat';
import { z } from 'zod';
import { TableError, validateRandomTables, type RandomTableDocument } from './randomTables';

const selectedIds = z.array(z.string().min(1).max(64)).max(50);
const collectionKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const legacyFile = z.strictObject({
  format: z.literal('retrorealm-content-collection'), formatVersion: z.literal(1), kind: z.literal('random-tables'),
  collectionId: z.string().regex(/^[0-9a-f]{32}$/), metadata, document: z.unknown(), sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const namedFile = legacyFile.extend({
  formatVersion: z.literal(2), origin: z.strictObject({ namespace: z.string().regex(/^[0-9a-f]{32}$/), key: collectionKey }),
});
const manifest = z.discriminatedUnion('formatVersion', [legacyFile, namedFile]);
const reviewChoices = z.strictObject({
  revision: z.int().nonnegative(),
  decisions: z.array(z.strictObject({ id: z.string().max(64), use: z.enum(['local', 'incoming']) })).max(50),
});
export const collectionCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('export'), selected: selectedIds.min(1), metadata, key: collectionKey.optional() }),
  z.strictObject({ action: z.literal('preview'), selected: selectedIds.optional(), file: manifest, review: reviewChoices.optional() }),
]);
type Command = z.infer<typeof collectionCommand>;
type Table = RandomTableDocument['tables'][number];

function includeDependencies(tables: Table[], selected: string[]) {
  const byId = new Map(tables.map(t => [t.id, t]));
  const included = new Set<string>();
  function visit(id: string) {
    if (included.has(id)) return;
    const table = byId.get(id);
    if (!table) throw new TableError('A selected or linked table is missing.');
    included.add(id);
    for (const entry of table.entries) if (entry.next) visit(entry.next);
  }
  selected.forEach(visit);
  return tables.filter(t => included.has(t.id));
}

export function reviewTableCollection(campaignId: string, revision: number, saved: RandomTableDocument, cmd: Command) {
  const ownId = hash('retrorealm-table-collection/' + campaignId).slice(0, 32);
  if (cmd.action === 'export') {
    const document = { version: 1 as const, tables: includeDependencies(saved.tables, cmd.selected) };
    const key = cmd.key;
    // Package identities may differ while shared tables retain their source namespace.
    const payload = {
      format: 'retrorealm-content-collection' as const, formatVersion: key ? 2 : 1,
      kind: 'random-tables' as const, collectionId: key ? hash(ownId + '/' + key).slice(0, 32) : ownId,
      metadata: cmd.metadata, ...(key && { origin: { namespace: ownId, key } }), document,
    };
    const file = { ...payload, sha256: hash(JSON.stringify(payload)) };
    if (Buffer.byteLength(JSON.stringify(file)) > 256000) throw new TableError('Select fewer tables to fit the 256 KB collection file limit.');
    return { file };
  }

  if (Buffer.byteLength(JSON.stringify(cmd.file)) > 256000) throw new TableError('Choose a collection file of at most 256 KB.');
  const { sha256, document: raw, ...header } = cmd.file;
  const document = validateRandomTables(raw);
  if (!document.tables.length) throw new TableError('A collection needs at least one table.');
  if (hash(JSON.stringify({ ...header, document })) !== sha256) throw new TableError('The collection checksum does not match.');
  const namespace = header.formatVersion === 2 ? header.origin.namespace : header.collectionId;
  if (header.formatVersion === 2 && hash(namespace + '/' + header.origin.key).slice(0, 32) !== header.collectionId)
    throw new TableError('The package key and originating collection do not match.');
  if (cmd.review && cmd.review.revision !== revision)
    throw new TableError('The destination tables changed. Review the file again before choosing updates.');
  const decisions = new Map(cmd.review?.decisions.map(d => [d.id, d.use]));
  const selected = cmd.selected ?? document.tables.map(t => t.id);
  const wanted = includeDependencies(document.tables, selected);
  const localId = (id: string) => namespace === ownId ? id : 'col-' + hash(namespace + '/' + id).slice(0, 40);
  const byId = new Map(saved.tables.map(t => [t.id, t]));
  const additions: Table[] = [];
  const replacements = new Map<string, Table>();
  const resources = wanted.map(source => {
    // Remap resource references through the same identity function as roots.
    const target = { ...source, id: localId(source.id), entries: source.entries.map(e => e.next ? { ...e, next: localId(e.next) } : e) };
    const existing = byId.get(target.id);
    const status = !existing ? 'new' : JSON.stringify(existing) === JSON.stringify(target) ? 'present' : 'conflict';
    if (!existing) additions.push(target as Table);
    const decision = decisions.get(source.id);
    if (status === 'conflict' && decision === 'incoming') replacements.set(target.id, target as Table);
    return { ...(status === 'conflict' && { current: existing, incoming: target, decision }), id: source.id, name: source.name, localId: target.id, dependency: !selected.includes(source.id), status };
  });
  if ([...decisions.keys()].some(id => !resources.some(row => row.id === id && row.status === 'conflict')))
    throw new TableError('A selected conflict has changed. Review the file again.');
  let problem = resources.some(r => r.status === 'conflict' && !r.decision) ? 'An installed table differs. Resolve it before importing this selection.'
    : saved.tables.length + additions.length > 50 ? 'This selection exceeds the campaign limit of 50 tables.' : null;
  let combined: RandomTableDocument | null = null;
  if (!problem && (additions.length || replacements.size)) {
    try {
      combined = validateRandomTables({ version: 1, tables: [...saved.tables.map(t => replacements.get(t.id) ?? t), ...additions] });
    } catch (error) {
      if (!(error instanceof TableError)) throw error;
      problem = error.message;
    }
  }
  return { revision, resources, problem, combined };
}
