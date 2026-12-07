import type { Response } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { withMapsLocked } from '../utils/mapTokens';
import { readTokens, toJson } from '../utils/prisma-json';
import { MAP_LIMITS } from '../validators/maps';
import { checkPosition, countMembers, EncounterError, members, point, recipe } from '../services/encounterFormation';
import { resendInitiative } from '../websocket/handlers/initiative';
import { encounterSources } from '../services/encounterSources';

const id = z.string().uuid();
const faceRows = z.array(z.array(z.number().int().min(1).max(20)).max(32)).max(32);
const target = { id, anchor: point };
const commandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('visibility'), visible: z.boolean(),
    tokenIds: z.array(id).min(1).max(32).refine(ids => new Set(ids).size === ids.length, 'Select each creature once.'),
  }).strict(),
  z.object({ action: z.literal('save'), id, revision: z.number().int().nonnegative().nullable(), recipe }).strict(),
  z.object({ action: z.literal('delete'), id, revision: z.number().int().nonnegative() }).strict(),
  z.object({ action: z.literal('preview'), ...target, faces: faceRows.optional() }).strict(),
  z.object({ action: z.literal('place'), ...target, requestId: id, digest: z.string().regex(/^[a-f0-9]{64}$/), faces: faceRows }).strict(),
]);

async function gmMap(req: AuthenticatedRequest) {
  const { campaignId, id } = req.params;
  const map = await prisma.map.findFirst({
    where: { id, campaignId, campaign: { memberships: { some: { userId: req.session.userId!, role: 'GM' } } } },
    select: { campaign: { select: { gameSystem: true } } },
  });
  if (!map) throw new EncounterError('Map unavailable.', 404);
  return map.campaign;
}
function sendError(err: unknown, res: Response) {
  if (err instanceof EncounterError) return res.status(err.status).json({ message: err.message });
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
    return res.status(409).json({ message: 'This group already exists. Reload it before editing.' });
  throw err;
}
export async function listEncounterGroups(req: AuthenticatedRequest, res: Response) {
  try {
    const { gameSystem } = await gmMap(req);
    const groups = await prisma.encounterGroup.findMany({ where: { campaign: {
      gameSystem, memberships: { some: { userId: req.session.userId!, role: 'GM' } },
    } }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    return res.set('Cache-Control', 'private, no-store').json({ groups });
  } catch (err) { return sendError(err, res); }
}

// The map router supplies its ordinary, role-filtered token refresh after
// commit. Group definitions and review data are never sent on a shared socket.
export function encounterCommand(refresh: (campaignId: string, mapId: string) => void) {
  return async function writeEncounterGroup(req: AuthenticatedRequest, res: Response) {
    try {
      const { campaignId, id: mapId } = req.params;
      const userId = req.session.userId!;
      const { gameSystem } = await gmMap(req);
      const input = commandSchema.safeParse(req.body);
      if (!input.success) throw new EncounterError(input.error.issues[0].message);
      const c = input.data;
      res.set('Cache-Control', 'private, no-store');
      if (c.action === 'visibility') {
        const selected = new Set(c.tokenIds);
        const changed = await withMapsLocked([mapId], async tx => {
          const map = await tx.map.findFirst({ where: { id: mapId, campaignId,
            campaign: { memberships: { some: { userId, role: 'GM' } } } }, select: { tokens: true } });
          if (!map) throw new EncounterError('Map unavailable.', 404);
          const tokens = readTokens(map.tokens);
          const picked = tokens.filter(token => selected.has(token.id));
          if (picked.length !== selected.size || picked.some(token =>
            token.layer !== 'token' || token.type !== 'npc' || token.characterId)) {
            throw new EncounterError('The selected creatures changed. Review the map and try again.', 409);
          }
          if (picked.every(token => token.visible === c.visible)) return false;
          const updated = tokens.map(token => selected.has(token.id) ? { ...token, visible: c.visible } : token);
          await tx.map.update({ where: { id: mapId }, data: { tokens: toJson(updated) } });
          return true;
        });
        if (changed) {
          refresh(campaignId, mapId);
          await resendInitiative(campaignId);
        }
        return res.json({ count: selected.size });
      }
      if (c.action === 'save') {
        await encounterSources(campaignId, gameSystem, userId, c.recipe.members);
        const data = { ...c.recipe, members: toJson(c.recipe.members) };
        if (c.revision === null) await prisma.encounterGroup.create({ data: { id: c.id, campaignId, ...data } });
        else if (!(await prisma.encounterGroup.updateMany({ where: { id: c.id, campaignId, revision: c.revision },
          data: { ...data, revision: { increment: 1 } } })).count) throw new EncounterError('Reload the changed group.', 409);
        return res.json({ id: c.id });
      }
      if (c.action === 'delete') {
        if (!(await prisma.encounterGroup.deleteMany({ where: { id: c.id, campaignId, revision: c.revision } })).count)
          throw new EncounterError('Reload the changed group.', 409);
        return res.json({ id: c.id });
      }
      const receipt = c.action === 'place' ? { mapId_requestId: { mapId, requestId: c.requestId } } : undefined;
      const replay = (record: { digest: string; tokenIds: Prisma.JsonValue }) => {
        if (c.action !== 'place' || c.digest !== record.digest) throw new EncounterError('Placement identifier already used.', 409);
        return { tokenIds: record.tokenIds };
      };
      if (receipt) {
        const previous = await prisma.encounterPlacement.findUnique({ where: receipt });
        if (previous) return res.json(replay(previous));
      }
      const group = await prisma.encounterGroup.findFirst({ where: { id: c.id, campaign: {
        gameSystem, memberships: { some: { userId, role: 'GM' } },
      } } });
      if (!group) throw new EncounterError('Encounter unavailable.', 404);
      const rows = members.parse(group.members);
      const sources = await encounterSources(campaignId, gameSystem, userId, rows);
      if (c.faces && c.faces.length !== rows.length) throw new EncounterError('Supply dice for each encounter row.');
      const rolls = rows.map((row, i) => countMembers(row, c.faces?.[i]));
      const tokens = rows.flatMap((row, index) => {
        const source = sources[index];
        return Array.from({ length: rolls[index].count }, (_, n) => ({
          ...source, name: row.name || source.name, visible: !row.hidden,
          position: { x: c.anchor.x + row.offset.x + n * source.size.width, y: c.anchor.y + row.offset.y },
        }));
      });
      if (tokens.length > 64) throw new EncounterError('Place at most 64 creatures together.');
      const faces = rolls.map(roll => roll.faces);
      const digest = createHash('sha256').update(JSON.stringify([mapId, group.id, group.revision, c.anchor, faces, tokens])).digest('hex');
      const result = await withMapsLocked([mapId], async tx => {
        if (receipt) {
          const existing = await tx.encounterPlacement.findUnique({ where: receipt });
          if (existing) return replay(existing);
        }
        const map = await tx.map.findFirst({ where: { id: mapId, campaignId, campaign: { memberships: { some: { userId, role: 'GM' } } } },
          select: { width: true, height: true, gridSize: true, wallsBlockMovement: true, wallSegments: true, tokens: true } });
        if (!map) throw new EncounterError('Map unavailable.', 404);
        const stillAvailable = await tx.encounterGroup.findFirst({ where: {
          id: group.id, revision: group.revision, campaign: { gameSystem, memberships: { some: { userId, role: 'GM' } } },
        }, select: { id: true } });
        if (!stillAvailable) throw new EncounterError('The group changed. Review it again.', 409);
        const old = readTokens(map.tokens);
        if (old.length + tokens.length > MAP_LIMITS.maxTokens) throw new EncounterError('This group would exceed the map token limit.');
        const occupied = old.map(({ position, size, layer }) => ({ position, size, layer }));
        for (const token of tokens) {
          checkPosition(map, token, occupied);
          occupied.push(token);
        }
        if (c.action === 'preview') return { faces, digest, tokens: tokens.map(({ name, position, visible, size }) => ({ name, position, visible, size })) };
        if (!tokens.length || c.digest !== digest) throw new EncounterError('Review the encounter again before placing it.', 409);
        const placed = tokens.map(token => ({ ...token, id: randomUUID() }));
        const tokenIds = placed.map(token => token.id);
        await tx.map.update({ where: { id: mapId }, data: { tokens: toJson([...old, ...placed]) } });
        await tx.encounterPlacement.create({ data: { mapId, requestId: c.requestId, digest, tokenIds } });
        return { tokenIds };
      });
      if (c.action === 'place') refresh(campaignId, mapId);
      return res.json(result);
    } catch (err) { return sendError(err, res); }
  };
}
