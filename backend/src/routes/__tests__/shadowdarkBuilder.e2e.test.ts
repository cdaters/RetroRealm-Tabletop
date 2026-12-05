import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import {
  cleanupCampaigns,
  cleanupUsers,
  createTestCampaign,
  createTestUser,
  prisma,
  TEST_PASSWORD,
} from '../../__tests__/helpers/db';
const app = createTestApp();

it('allows a personal draft and the campaign builder only for an eligible member, without creating sheets', async () => {
  const user = await createTestUser(),
    other = await createTestUser();
  const campaign = await createTestCampaign(other.id, { gameSystem: 'SHADOWDARK' });
  try {
    const api = request.agent(app),
      url = '/api/characters/shadowdark-builder';
    await request(app).get(url).expect(401);
    await api.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD }).expect(200);
    expect((await api.get(url).expect(200)).body.entries).toEqual(expect.any(Array));
    await api.get(url).query({ campaignId: campaign.id }).expect(404);
    await prisma.campaignMembership.create({
      data: { campaignId: campaign.id, userId: user.id, role: 'SPECTATOR' },
    });
    await api.get(url).query({ campaignId: campaign.id }).expect(404);
    await prisma.campaignMembership.update({
      where: { userId_campaignId: { campaignId: campaign.id, userId: user.id } },
      data: { role: 'PLAYER' },
    });
    await api.get(url).query({ campaignId: campaign.id }).expect(200);
    await api.get(url).query({ campaignId: randomUUID() }).expect(404);
    await api
      .get(url)
      .query({ campaignId: campaign.id, id: 'unavailable:equipment:unit', revision: 1 })
      .expect(409);
    await api.get(url).query({ offset: '-1' }).expect(400);
    expect(await prisma.character.count({ where: { userId: user.id } })).toBe(0);
  } finally {
    await cleanupCampaigns([campaign.id]);
    await cleanupUsers([user.id, other.id]);
  }
});
