import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { rollDice, DiceParserError } from '../utils/dice-parser';
import { withMapsLocked } from '../utils/mapTokens';
import { shadowdarkCharacterDataSchema } from '../validators/game-systems/shadowdark.schema';
import { loadLightClocks } from './lightClocks';
import { clockRemaining, managedLights } from '../utils/mapLights';
import { readTokens, toJson } from '../utils/prisma-json';

const uuid = z.string().uuid();
const receipt = { commandId: uuid, revision: z.number().int().nonnegative().max(2147483646) };
const faces = z.array(z.number().int().positive().max(1000)).max(100).optional();
const rollInput = z.object({ characterId: uuid, label: z.string().trim().min(1).max(80), expression: z.string().trim().min(1).max(200) });
export const luckCommand = z.discriminatedUnion('action', [
  z.object({ ...receipt, action: z.literal('party'), enabled: z.boolean(),
    party: z.array(uuid).max(50), newCharacters: z.array(uuid).max(50) }).strict(),
  z.object({ ...receipt, action: z.literal('adjust'), delta: z.number().int().min(-50).max(50),
    reason: z.string().trim().min(1).max(200) }).strict(),
  rollInput.extend({ ...receipt, action: z.literal('roll'), faces }).strict(),
  z.object({ ...receipt, action: z.literal('reroll'), rollId: uuid, faces }).strict(),
]);

type LuckCommand = z.infer<typeof luckCommand>;
const priorRoll = rollInput.extend({ spent: z.boolean() });
export class SoloLuckError extends Error {}

async function eligibleParty(tx: Prisma.TransactionClient, campaignId: string, gmId: string) {
  const characters = await tx.character.findMany({
    where: { campaignId, gameSystem: 'SHADOWDARK', userId: gmId },
    select: { id: true, name: true, data: true },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  return characters.filter(character => !shadowdarkCharacterDataSchema.safeParse(character.data).data?.travelAnimal);
}

async function partyOverview(tx: Prisma.TransactionClient, campaignId: string, gmId: string) {
  const [characters, campaign] = await Promise.all([
    eligibleParty(tx, campaignId, gmId),
    tx.campaign.findUnique({ where: { id: campaignId }, select: {
      currentMap: { select: { campaignId: true, tokens: true, lights: true } },
    } }),
  ]);
  const map = campaign?.currentMap;
  const tokens = readTokens(map?.tokens);
  const sources = managedLights(map?.lights);
  const now = Date.now();
  const clocks = map ? await loadLightClocks([map], tx, now) : new Map();
  return characters.map(({ id, name, data }) => {
    const sheet = shadowdarkCharacterDataSchema.safeParse(data);
    const pieces = tokens.filter(token => token.characterId === id);
    const holders = new Set(pieces.map(token => token.id));
    const conditions = [...new Set(pieces.flatMap(token => token.conditions ?? []))];
    const lights = sources.flatMap(source => {
      const { tokenId, name, fuel } = source.management;
      if (!tokenId || !holders.has(tokenId)) return [];
      const clock = fuel?.clockId ? clocks.get(fuel.clockId) : undefined;
      if (fuel && (!clock || clockRemaining(clock, now) <= 0)) return [];
      if (!source.enabled && !clock) return [];
      const remaining = clock && (clock.remainingRounds === undefined ? { remainingMs: clockRemaining(clock, now) }
        : { remainingRounds: clock.remainingRounds });
      return [{ name, covered: !source.enabled, ...remaining }];
    });
    return { id, name, conditions, lights, ...(sheet.success && {
      level: sheet.data.level, ac: sheet.data.ac, hp: sheet.data.hp,
      inventory: sheet.data.inventory?.map(({ name, quantity }) => ({ name, quantity })),
    }) };
  });
}

function withLuck<T>(campaignId: string, gmId: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return withMapsLocked(['!solo-luck:' + campaignId], async tx => {
    const campaign = await tx.campaign.findFirst({
      where: { id: campaignId, gameSystem: 'SHADOWDARK', soloWorkspaceEnabled: true,
        memberships: { some: { userId: gmId, role: 'GM' } } },
      select: { id: true },
    });
    if (!campaign) throw new SoloLuckError('Enable the SoloDark workspace to manage party luck.');
    return work(tx);
  });
}

async function readLuck(tx: Prisma.TransactionClient, campaignId: string, gmId: string) {
  const [luck, characters, events] = await Promise.all([
    tx.soloLuck.findUnique({ where: { campaignId } }),
    partyOverview(tx, campaignId, gmId),
    tx.soloLuckEvent.findMany({
      where: { campaignId }, orderBy: { revision: 'desc' }, take: 25,
      select: { commandId: true, kind: true, revision: true, detail: true, recordedAt: true },
    }),
  ]);
  return {
    enabled: luck?.enabled ?? false,
    revision: luck?.revision ?? 0,
    balance: luck?.balance ?? 0,
    party: luck?.party ?? [],
    starts: luck?.starts ?? [],
    latestRoll: luck?.latestRoll ?? null,
    characters,
    events,
  };
}

export function readSoloLuck(campaignId: string, gmId: string) {
  return withLuck(campaignId, gmId, tx => readLuck(tx, campaignId, gmId));
}

export function applySoloLuck(campaignId: string, gmId: string, command: LuckCommand) {
  return withLuck(campaignId, gmId, async tx => {
    const identity = { campaignId, commandId: command.commandId };
    const previous = await tx.soloLuckEvent.findUnique({ where: { campaignId_commandId: identity } });
    if (previous) {
      const original = luckCommand.safeParse(previous.input);
      if (previous.actorId !== gmId || !original.success || JSON.stringify(original.data) !== JSON.stringify(command)) {
        throw new SoloLuckError('That luck command has already been used.');
      }
      return readLuck(tx, campaignId, gmId);
    }
    const luck = await tx.soloLuck.upsert({
      where: { campaignId }, create: { campaignId, party: [], starts: [] }, update: {},
    });
    if (luck.revision !== command.revision) throw new SoloLuckError('Party luck changed. Review the latest state.');
    const eligible = new Map((await eligibleParty(tx, campaignId, gmId)).map(character => [character.id, character.name]));
    const next = { enabled: luck.enabled, revision: luck.revision + 1, balance: luck.balance,
      party: luck.party, starts: luck.starts, latestRoll: luck.latestRoll };
    let detail: Record<string, unknown>;
    if (command.action === 'party') {
      const party = [...new Set(command.party)];
      const starts = [...new Set(command.newCharacters)];
      if (party.some(id => !eligible.has(id)) || starts.some(id => !party.includes(id) || luck.starts.includes(id))) {
        throw new SoloLuckError('Choose your current party and mark starting luck only for newly created characters.');
      }
      if (command.enabled && !party.length) throw new SoloLuckError('Choose at least one party character.');
      if (!command.enabled && starts.length) throw new SoloLuckError('Enable SoloDark luck before granting starting luck.');
      next.enabled = command.enabled;
      next.party = party;
      next.starts = [...luck.starts, ...starts];
      next.balance = Math.min(party.length, luck.balance + starts.length);
      next.latestRoll = null;
      detail = { enabled: next.enabled, party, starts, balance: next.balance };
    } else {
      if (!luck.enabled) throw new SoloLuckError('Enable SoloDark luck first.');
      if (luck.party.some(id => !eligible.has(id))) throw new SoloLuckError('Update the party before using luck.');
      if (command.action === 'adjust') {
        next.balance += command.delta;
        if (next.balance < 0 || next.balance > luck.party.length || command.delta === 0) {
          throw new SoloLuckError('Enter an adjustment that keeps the balance within the party limit.');
        }
        detail = { reason: command.reason, delta: command.delta, balance: next.balance };
      } else {
        let input: z.infer<typeof rollInput>;
        const spent = command.action === 'reroll';
        if (spent) {
          if (!luck.balance || command.rollId !== luck.latestRoll) {
            throw new SoloLuckError('Spend luck only on the most recent gameplay roll.');
          }
          const roll = await tx.soloLuckEvent.findUniqueOrThrow({ where: {
            campaignId_commandId: { campaignId, commandId: command.rollId },
          } });
          input = priorRoll.parse(roll.detail);
          next.balance -= 1;
        } else input = command;

        const character = eligible.get(input.characterId);
        if (!character || !luck.party.includes(input.characterId)) throw new SoloLuckError('Choose a current party character.');
        let result;
        try { result = rollDice(input.expression, command.faces); }
        catch (error) {
          if (!(error instanceof DiceParserError)) throw error;
          throw new SoloLuckError(error.message);
        }
        if (!result.rolls.some(term => term.results?.length)) throw new SoloLuckError('Enter a gameplay roll with at least one die.');
        // SoloDark V1 p. 1 awards luck on a natural 20. Only a kept d20
        // counts. An unused advantage or disadvantage die has no outcome.
        const earned = result.rolls.some(term => term.sides === 20 && term.kept?.includes(20))
          && next.balance < luck.party.length;
        if (earned) next.balance += 1;
        next.latestRoll = command.commandId;
        detail = { ...rollInput.parse(input), character, result, spent, earned,
          method: command.faces ? 'physical' : 'digital',
          rerolls: command.action === 'reroll' ? command.rollId : null, balance: next.balance };
      }
    }

    await tx.soloLuck.update({ where: { campaignId }, data: next });
    await tx.soloLuckEvent.create({ data: {
      ...identity, revision: next.revision, kind: command.action, actorId: gmId,
      input: toJson(command), detail: toJson(detail),
    } });
    return readLuck(tx, campaignId, gmId);
  });
}
