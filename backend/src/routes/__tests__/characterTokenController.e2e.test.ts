/**
 * A token bound to a character is controlled by that character's owner
 * unless the request names someone else.
 *
 * The controller is the whole of what makes a token a player's, on the
 * server and in the client. A client that bound a token to a character but
 * named no controller left the player with a token they could see but not
 * move, and that the server never counted as their eyes on a lit map.
 */

import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  prisma,
  createTestUser,
  createTestCampaign,
  cleanupUsers,
  cleanupCampaigns,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';

const app = createTestApp();

describe('POST /api/campaigns/:campaignId/maps/:id/tokens with a characterId', () => {
  let gmId: string;
  let playerId: string;
  let campaignId: string;
  let otherCampaignId: string;
  let mapId: string;
  let otherPlayerId: string;
  let characterId: string;
  let strayCharacterId: string;
  let player: ReturnType<typeof request.agent>;
  let gm: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    const gmUser = await createTestUser({ displayName: 'Controller GM' });
    gmId = gmUser.id;
    const campaign = await createTestCampaign(gmId, { name: 'Controller' });
    campaignId = campaign.id;
    await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });

    const playerUser = await createTestUser({ displayName: 'Controller Player' });
    playerId = playerUser.id;
    player = request.agent(app);
    await player.post('/api/auth/login').send({ email: playerUser.email, password: TEST_PASSWORD }).expect(200);
    await prisma.campaignMembership.create({ data: { userId: playerId, campaignId, role: 'PLAYER', characterIds: [] } });
    characterId = (await prisma.character.create({ data: { userId: playerId, campaignId, name: 'Aldra', data: {} } })).id;

    const otherPlayerUser = await createTestUser({ displayName: 'Controller Other Player' });
    otherPlayerId = otherPlayerUser.id;
    await prisma.campaignMembership.create({ data: { userId: otherPlayerId, campaignId, role: 'PLAYER', characterIds: [] } });

    const other = await createTestCampaign(gmId, { name: 'Elsewhere' });
    otherCampaignId = other.id;
    strayCharacterId = (await prisma.character.create({ data: { userId: playerId, campaignId: otherCampaignId, name: 'Stray', data: {} } })).id;

    mapId = (await prisma.map.create({
      data: {
        campaignId,
        name: 'Controller Map',
        imageUrl: '/api/assets/maps/placeholder',
        baseLayerUrl: '/api/assets/maps/placeholder',
        width: 20,
        height: 20,
        gridSize: 50,
        tokens: [],
        annotations: [],
      },
    })).id;

    gm = request.agent(app);
    const res = await gm.post('/api/auth/login').send({ email: gmUser.email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
  });

  afterAll(async () => {
    await cleanupCampaigns([campaignId, otherCampaignId]);
    await cleanupUsers([gmId, playerId, otherPlayerId]);
  });

  const create = (body: Record<string, unknown>) =>
    gm.post(`/api/campaigns/${campaignId}/maps/${mapId}/tokens`).send({ name: 'Aldra', position: { x: 1, y: 1 }, type: 'player', ...body });

  it('links, reassigns and unlinks the same player token with its original state and burning light', async () => {
    const { body: { token } } = await create({
      controlledBy: otherPlayerId, hp: { current: 3, max: 8, temp: 1 }, rotation: 90,
      sightRadius: 6, conditions: ['Hidden'], obscured: true, initiative: 4, notes: 'Synthetic note',
    }).expect(201);
    const clock = await prisma.lightClock.create({ data: { campaignId, remainingMs: 3600000, deadline: new Date(Date.now()+3600000) } });
    const lights = [{ id: 'fixture-light', enabled: true, x: 50, y: 50, brightRadius: 6, dimRadius: 6,
      color: '#ffcc66', management: { tokenId: token.id, clockId: clock.id, revision: 1, fuel: { durationMs: 3600000 } } }];
    await prisma.map.update({ where: { id: mapId }, data: { lights } });
    const replacement = await prisma.character.create({ data: { userId: gmId, campaignId, name: 'Second sheet', data: {} } });
    const url = `/api/campaigns/${campaignId}/maps/${mapId}/tokens/${token.id}`;
    const change = (from: string | null, to: string | null) => gm.put(url).send({ characterLink: { from, to } });
    const results = await Promise.all([change(null, characterId), change(null, replacement.id)]);
    expect(results.map(r => r.status).sort()).toEqual([200,409]);
    const first = results.find(r => r.status === 200)!.body.token;
    expect(first).toEqual({ ...token, characterId: first.characterId });
    const next = first.characterId === characterId ? replacement.id : characterId;
    expect((await change(first.characterId, next).expect(200)).body.token).toEqual({ ...token, characterId: next });
    expect((await change(next, null).expect(200)).body.token).toEqual(token);
    expect((await prisma.map.findUniqueOrThrow({ where: { id: mapId } })).lights).toEqual(lights);
    expect(await prisma.lightClock.findUniqueOrThrow({ where: { id: clock.id } })).toEqual(clock);
  });

  it('reconnects an unassigned token to a reviewed player and sheet in one retryable edit', async () => {
    const token = (await create({}).expect(201)).body.token;
    const path = `/api/campaigns/${campaignId}/maps/${mapId}/tokens/${token.id}`;
    const pair = { characterLink: { from: null, to: characterId, restoreOwner: playerId } };
    await gm.put(path).send({ characterLink: { ...pair.characterLink, restoreOwner: otherPlayerId } }).expect(409);
    await gm.put(path).send({ characterLink: { ...pair.characterLink, to: strayCharacterId } }).expect(409);
    await gm.put(path).send({ controlledBy: otherPlayerId }).expect(200);
    await gm.put(path).send(pair).expect(409);
    await gm.put(path).send({ controlledBy: null }).expect(200);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect((await gm.put(path).send(pair).expect(200)).body.token).toEqual({ ...token, characterId, controlledBy: playerId });
    }
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    await player.put(path).send(pair).expect(403);
  });

  it('refuses a controller, foreign sheet, incompatible system, absent owner, and non-player token', async () => {
    const { body: { token } } = await create({ controlledBy: playerId }).expect(201);
    const url = `/api/campaigns/${campaignId}/maps/${mapId}/tokens/${token.id}`;
    await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
    const link = (to: string) => ({ characterLink: { from: null, to } });
    await player.put(url).send(link(characterId)).expect(403);
    await gm.put(url).send(link(strayCharacterId)).expect(400);
    const wrong = await prisma.character.create({ data: { userId: playerId, campaignId, name: 'Wrong system', gameSystem: 'SHADOWDARK', data: {} } });
    await gm.put(url).send(link(wrong.id)).expect(400);
    await create({ characterId: wrong.id }).expect(400);
    const departed = await createTestUser({ displayName: 'Former member' });
    try {
      const former = await prisma.character.create({ data: { userId: departed.id, campaignId, name: 'Former sheet', data: {} } });
      await gm.put(url).send(link(former.id)).expect(400);
      await create({ characterId: former.id }).expect(400);
    } finally { await cleanupUsers([departed.id]); }
    const npc = await create({ type: 'npc' }).expect(201);
    await gm.put(`/api/campaigns/${campaignId}/maps/${mapId}/tokens/${npc.body.token.id}`).send(link(characterId)).expect(400);
  });

  it.each(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', 'SHADOWDARK', null] as const)(
    'preserves placement and retrospective association for %s', async (gameSystem) => {
      await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem } });
      try {
        const sheet = await prisma.character.create({ data: { userId: playerId, campaignId, gameSystem, name: 'Compatible sheet', data: {} } });
        const placed = await create({ characterId: sheet.id }).expect(201);
        expect(placed.body.token.controlledBy).toBe(playerId);
        const { body: { token } } = await create({}).expect(201);
        const url = `/api/campaigns/${campaignId}/maps/${mapId}/tokens/${token.id}`;
        const linked = await gm.put(url).send({ characterLink: { from: null, to: sheet.id } }).expect(200);
        expect(linked.body.token).toEqual({ ...token, characterId: sheet.id });
        const unlinked = await gm.put(url).send({ characterLink: { from: sheet.id, to: null } }).expect(200);
        expect(unlinked.body.token).toEqual(token);
      } finally {
        await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: null } });
      }
    },
  );

  it("is controlled by the character's owner when no controller is given", async () => {
    const res = await create({ characterId });
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBe(playerId);
  });

  // An explicit null is the GM saying "nobody": a character's token the GM
  // took control of used to come back to its owner whenever it was moved or
  // duplicated, because the copy carried `controlledBy: null` and null read
  // as "not given".
  it('has no controller when the request says so with null', async () => {
    const res = await create({ characterId, controlledBy: null });
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBeNull();
  });

  it('keeps a controller the request names, when that is a player', async () => {
    const res = await create({ characterId, controlledBy: otherPlayerId });
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBe(otherPlayerId);
  });

  // The GM controls every token without being named on one, and a spectator
  // controls nothing, so `controlledBy` may only ever name a player.
  it('refuses a controller who is not a player of the campaign', async () => {
    const res = await create({ characterId, controlledBy: gmId });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/controlledBy/);
  });

  // The client names no controller when it places a character, so these two
  // are what a GM's own character and a spectator's come out as: nobody's,
  // which the GM moves. Naming their owner would be refused above.
  it("is placed with no controller when the character's owner is the GM", async () => {
    const own = await prisma.character.create({ data: { userId: gmId, campaignId, name: 'Ser GM', data: {} } });
    const res = await create({ characterId: own.id });
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBeNull();
    await prisma.character.delete({ where: { id: own.id } });
  });

  it("is placed with no controller when the character's owner is a spectator", async () => {
    const watcher = await createTestUser({ displayName: 'Controller Spectator' });
    await prisma.campaignMembership.create({ data: { userId: watcher.id, campaignId, role: 'SPECTATOR', characterIds: [] } });
    const theirs = await prisma.character.create({ data: { userId: watcher.id, campaignId, name: 'Watched', data: {} } });
    const res = await create({ characterId: theirs.id });
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBeNull();
    await prisma.character.delete({ where: { id: theirs.id } });
    await prisma.campaignMembership.deleteMany({ where: { userId: watcher.id } });
    await cleanupUsers([watcher.id]);
  });

  // Such a token used to be placed with no controller. It is refused now: the
  // initiative roll reads the bound sheet, and character ids are visible to
  // every member of any shared campaign.
  it('refuses a character that belongs to another campaign', async () => {
    const res = await create({ characterId: strayCharacterId });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/character/i);
  });

  it('gives an unbound token no controller unless one is named', async () => {
    const res = await create({});
    expect(res.status).toBe(201);
    expect(res.body.token.controlledBy).toBeNull();
  });
});
