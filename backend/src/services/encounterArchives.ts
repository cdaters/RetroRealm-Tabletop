import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ArchiveRefusedError } from '../utils/archive';
import { recipe } from './encounterFormation';

const groupSchema = recipe.extend({ revision: z.int().nonnegative().max(2147483646) });
const placementSchema = z.strictObject({
  mapIndex: z.int().nonnegative(), requestId: z.uuid(), digest: z.string().regex(/^[a-f0-9]{64}$/),
  tokenIds: z.array(z.uuid()).min(1).max(64).refine(ids => new Set(ids).size === ids.length),
});
export const encounterArchive = z.strictObject({
  version: z.literal(1), groups: z.array(groupSchema).max(10000), placements: z.array(placementSchema).max(20000),
});
type Archive = z.infer<typeof encounterArchive>;
type Placement = Archive['placements'][number];
export type EncounterLibrary = { creature: Map<string, string>; template: Map<string, string> };

export function libraryId(raw: unknown, index?: Map<string, string>) {
  const id = randomUUID();
  if (index) {
    const source = z.object({ sourceId: z.uuid() }).safeParse(raw);
    if (!source.success || index.has(source.data.sourceId))
      throw new ArchiveRefusedError('The encounter library has a missing or repeated source identifier.');
    index.set(source.data.sourceId, id);
  }
  return id;
}

export function restoreGroups(groups: Archive['groups'], library: EncounterLibrary, campaignId: string) {
  return groups.map(group => ({
    ...group, campaignId, members: group.members.map(member => {
      const sourceId = library[member.kind].get(member.sourceId);
      if (!sourceId) throw new ArchiveRefusedError('An encounter requires a creature or NPC template missing from this archive.');
      return { ...member, sourceId };
    }),
  }));
}

export function placementsByMap(placements: Placement[], mapCount: number) {
  const byMap = new Map<number, Placement[]>();
  const keys = new Set<string>();
  for (const placement of placements) {
    const key = placement.mapIndex + '/' + placement.requestId;
    if (keys.has(key) || placement.mapIndex >= mapCount)
      throw new ArchiveRefusedError('An encounter placement repeats a request or names a missing map.');
    keys.add(key);
    const rows = byMap.get(placement.mapIndex) ?? [];
    rows.push(placement);
    byMap.set(placement.mapIndex, rows);
  }
  return byMap;
}

export function restorePlacements(rows: Placement[], mapId: string, tokenIds: Map<string, string>) {
  return rows.map(({ requestId, digest, tokenIds: oldIds }) => ({
    mapId, requestId, digest, tokenIds: oldIds.map(oldId => {
      // A removed creature still has a receipt. Give it a destination identity
      // so retrying its placement cannot bring it back onto the map.
      const id = tokenIds.get(oldId) ?? randomUUID();
      tokenIds.set(oldId, id);
      return id;
    }),
  }));
}
