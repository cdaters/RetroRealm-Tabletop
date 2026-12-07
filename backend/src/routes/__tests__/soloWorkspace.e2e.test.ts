import { randomUUID } from 'node:crypto';
import { expireLightClocks } from '../../services/lightClocks';
import { advanceRoundCombat, beginRoundCombat } from '../../services/soloRounds';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
const gm = request.agent(app);
const player = request.agent(app);
let campaignId: string;
let ordinaryId: string;
let gmId: string;
let playerId: string;
let url: string;
const question = { question: 'Is the gate open?', odds: 'unlikely', faces: [20, 9] };

beforeAll(async () => {
  const keeper = await createTestUser();
  const viewer = await createTestUser();
  gmId = keeper.id;
  playerId = viewer.id;
  campaignId = (await createTestCampaign(gmId, { name: 'Solo oracle' })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { gameSystem: 'SHADOWDARK' } });
  ordinaryId = (await createTestCampaign(gmId, { name: 'Ordinary campaign' })).id;
  url = '/api/campaigns/' + campaignId + '/solo-workspace';
  await prisma.campaignMembership.createMany({ data: [
    { campaignId, userId: gmId, role: 'GM', characterIds: [] },
    { campaignId: ordinaryId, userId: gmId, role: 'GM', characterIds: [] },
    { campaignId, userId: playerId, role: 'PLAYER', characterIds: [] },
  ] });
  await gm.post('/api/auth/login').send({ email: keeper.email, password: TEST_PASSWORD }).expect(200);
  await player.post('/api/auth/login').send({ email: viewer.email, password: TEST_PASSWORD }).expect(200);
});

afterAll(async () => {
  await cleanupCampaigns([campaignId, ordinaryId]);
  await cleanupUsers([gmId, playerId]);
  await prisma.$disconnect();
});

it('requires explicit GM activation on a Shadowdark campaign and keeps Oracle rolls out of shared history', async () => {
  await gm.get(url).expect(200, { enabled: false });
  await gm.post(url + '/oracle').send(question).expect(409);
  await gm.put('/api/campaigns/' + ordinaryId + '/solo-workspace').send({ enabled: true }).expect(404);
  await player.put(url).send({ enabled: true }).expect(403);
  await gm.put(url).send({ enabled: true }).expect(200, { enabled: true });
  await gm.get(url).expect(200, { enabled: true });
  await player.get(url).expect(403);
  await player.post(url + '/oracle').send(question).expect(403);
  const answer = await gm.post(url + '/oracle').send(question).expect(200);
  expect(answer.body).toMatchObject({ kept: 9, answer: 'no', turnabout: true });
  expect(await prisma.diceRoll.count({ where: { campaignId } })).toBe(0);
  expect(await prisma.message.count({ where: { campaignId } })).toBe(0);
  await gm.put(url).send({ enabled: false }).expect(200, { enabled: false });
  await gm.post(url + '/oracle').send(question).expect(409);
});


it('spends round fuel once, preserves it across an interrupted encounter, and leaves time-based fuel alone', async () => {
  const rounds = url + '/round-lights';
  await gm.put(url).send({ enabled: true }).expect(200);
  await gm.get(rounds).expect(200, { enabled: false, round: 0, combat: false, recovery: null });
  await player.put(rounds).send({ enabled: true }).expect(403);
  await gm.put(rounds).send({ enabled: true }).expect(200);
  await gm.put(url).send({ enabled: false }).expect(409);

  const makeClock = (data: { remainingRounds?: number; roundPaused?: boolean; deadline?: Date }) =>
    prisma.lightClock.create({ data: { campaignId, remainingMs: 0, ...data } });
  const shared = await makeClock({ remainingRounds: 10 });
  const paused = await makeClock({ remainingRounds: 7, roundPaused: true });
  const real = await makeClock({ deadline: new Date(Date.now() + 60_000) });
  const values = async () => {
    const clocks = await prisma.lightClock.findMany({ where: { campaignId } });
    return [shared.id, paused.id].map(id => clocks.find(clock => clock.id === id)?.remainingRounds);
  };

  const concurrent = await Promise.all([0, 0].map(expectedRound => gm.post(rounds + '/advance').send({ expectedRound })));
  expect(concurrent.map(result => result.status).sort()).toEqual([200, 409]);
  expect(await values()).toEqual([9, 7]);
  expect(await expireLightClocks(Date.now() + 120_000)).toContain(real.id);
  expect(await values()).toEqual([9, 7]);

  const encounter = randomUUID();
  await beginRoundCombat(campaignId, encounter);
  await gm.post(rounds + '/advance').send({ expectedRound: 1 }).expect(409);
  const receipts = await Promise.all([1, 1].map(round => advanceRoundCombat(campaignId, encounter, round)));
  expect(receipts.filter(Boolean)).toHaveLength(1);
  expect(await values()).toEqual([8, 7]);

  // A restarted process has no in-memory initiative for this durable encounter.
  await gm.get(rounds).expect(200, { enabled: true, round: 2, combat: true, recovery: encounter });
  await gm.post(rounds + '/recover').send({ encounter: randomUUID() }).expect(409);
  await player.post(rounds + '/recover').send({ encounter }).expect(403);
  await gm.post(rounds + '/recover').send({ encounter }).expect(200, { enabled: true, round: 2, combat: false, recovery: null });
  expect(await values()).toEqual([8, 7]);
  await expect(advanceRoundCombat(campaignId, encounter, 1)).rejects.toThrow();
  for (let expectedRound = 2; expectedRound < 11; expectedRound++) {
    await gm.post(rounds + '/advance').send({ expectedRound }).expect(200);
  }
  expect(await values()).toEqual([0, 7]);
});

it('keeps opted-in SoloDark party luck and gameplay rerolls atomic and separate from the Oracle', async () => {
  await gm.put(url).send({ enabled: true }).expect(200);
  const path = url + '/luck';
  const owned = await Promise.all(['Torchbearer', 'Scout'].map(name => prisma.character.create({
    data: { userId: gmId, campaignId, name, gameSystem: 'SHADOWDARK', data: { characterName: name } },
  })));
  const party = owned.map(character => character.id);
  const companion = await prisma.character.create({ data: { userId: gmId, campaignId, name: 'Hound', gameSystem: 'SHADOWDARK',
    data: { characterName: 'Hound', travelAnimal: { kind: 'companion', pcInjuryProcedure: true } } } });
  expect((await gm.get(path).expect(200)).body.characters.map((c: { id: string }) => c.id)).not.toContain(companion.id);
  await gm.post(path).send({ commandId: randomUUID(), revision: 0, action: 'party', enabled: true,
    party: [...party, companion.id], newCharacters: [companion.id] }).expect(409);

  await player.get(path).expect(403);
  expect((await gm.get(path).expect(200)).body).toMatchObject({ enabled: false, balance: 0, party: [] });

  const start = { commandId: randomUUID(), revision: 0, action: 'party', enabled: true, party, newCharacters: [party[0]] };
  const views = await Promise.all([start, start].map(command => gm.post(path).send(command).expect(200)));
  expect(views.map(view => view.body.balance)).toEqual([1, 1]);
  await gm.post(path).send({ ...start, commandId: randomUUID(), revision: 1 }).expect(409);
  await gm.post(url + '/oracle').send({ question: 'Is the door open?', odds: 'even', faces: [20] }).expect(200);
  expect((await gm.get(path).expect(200)).body.balance).toBe(1);

  const check = { commandId: randomUUID(), revision: 1, action: 'roll', characterId: party[0],
    label: 'Climb', expression: '2d20kl1+2', faces: [20, 3] };
  const disadvantaged = (await gm.post(path).send(check).expect(200)).body;
  expect(disadvantaged).toMatchObject({ balance: 1, latestRoll: check.commandId });
  expect(disadvantaged.events[0].detail.result.total).toBe(5);
  await gm.post(path).send({ ...check, commandId: randomUUID() }).expect(409);

  const reroll = { commandId: randomUUID(), revision: 2, action: 'reroll', rollId: check.commandId, faces: [20, 20] };
  const rerolled = (await gm.post(path).send(reroll).expect(200)).body;
  expect(rerolled).toMatchObject({ balance: 1, latestRoll: reroll.commandId });
  expect(rerolled.events[0].detail).toMatchObject({ earned: true, spent: true, rerolls: check.commandId, result: { total: 22 } });
  await gm.post(path).send({ ...reroll, commandId: randomUUID(), revision: 3 }).expect(409);
  await gm.post(path).send({ ...reroll, faces: [1, 1] }).expect(409);

  const attack = { action: 'roll', commandId: randomUUID(), revision: 3, label: 'Attack',
    characterId: party[1], expression: '1d20', faces: [20] };
  expect((await gm.post(path).send(attack).expect(200)).body.balance).toBe(2);
  const capped = { ...attack, commandId: randomUUID(), revision: 4 };
  expect((await gm.post(path).send(capped).expect(200)).body.events[0].detail.earned).toBe(false);
  const damage = { ...attack, commandId: randomUUID(), revision: 5, label: 'Damage', expression: '1d6+2' };
  await gm.post(path).send(damage).expect(409);
  delete (damage as { faces?: number[] }).faces;
  const digital = (await gm.post(path).send(damage).expect(200)).body.events[0].detail;
  expect(digital).toMatchObject({ method: 'digital', balance: 2, earned: false });
  expect(digital.result.total).toBeGreaterThanOrEqual(3);
  expect(digital.result.total).toBeLessThanOrEqual(8);
  const adjustment = { action: 'adjust', commandId: randomUUID(), revision: 6, delta: -1, reason: 'Table correction' };
  expect((await gm.post(path).send(adjustment).expect(200)).body.balance).toBe(1);
});

it('starts and advances optional game time without advancing fuel or accepting a stale update', async () => {
  await gm.put(url).send({ enabled: true }).expect(200);
  const path = url + '/game-time';
  const before = (await gm.get(url + '/round-lights').expect(200)).body.round;
  await player.get(path).expect(403);
  await gm.get(path).expect(200, { minute: null });
  await gm.put(path).send({ expectedMinute: null, minute: 0 }).expect(200, { minute: 0 });
  const advances = await Promise.all([15, 30].map(minute => gm.put(path).send({ expectedMinute: 0, minute })));
  expect(advances.map(result => result.status).sort()).toEqual([200, 409]);
  const saved = advances.find(result => result.ok)!.body.minute;
  await gm.get(path).expect(200, { minute: saved });
  const round = (await gm.get(url + '/round-lights').expect(200)).body.round;
  expect(round).toBe(before);
});
