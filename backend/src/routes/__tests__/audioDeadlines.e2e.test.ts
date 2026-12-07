import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Server } from 'socket.io';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { wav } from '../../__tests__/helpers/wholeFiles';
import { setCampaignAmbientAudio } from '../../services/atmosphereAudio';
import { finishElapsedAudio } from '../../services/audioDeadlines';

const emit = jest.fn();
const io = {to: () => ({emit})} as unknown as Server;
const player = request.agent(createTestApp());
const users: string[] = [];
let campaignId: string, folder: string, audioId: string, fallback: string;

beforeAll(async () => {
  const gm = await createTestUser();
  const member = await createTestUser();
  users.push(gm.id, member.id);
  campaignId = (await createTestCampaign(gm.id)).id;
  await prisma.campaignMembership.createMany({data: [
    {campaignId, userId: gm.id, role:'GM'}, {campaignId, userId:member.id, role:'PLAYER'},
  ]});
  await player.post('/api/auth/login').send({email:member.email, password:TEST_PASSWORD}).expect(200);
  folder = await mkdtemp(path.join(tmpdir(), 'deadline-'));
  async function createTrack(name:string) {
    const filePath = path.join(folder,name);
    const bytes = wav();
    await writeFile(filePath,bytes);
    return (await prisma.asset.create({data: {name, type:'AUDIO', scope:'USER', uploadedById:gm.id,
      filename:name,originalName:name,mimeType:'audio/wav',filePath,fileSize:bytes.length}})).id;
  }
  audioId = await createTrack('short.wav');
  fallback = await createTrack('day.wav');
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await prisma.asset.deleteMany({where:{id:{in:[audioId,fallback]}}});
  await cleanupUsers(users);
  if (folder) await rm(folder,{recursive:true,force:true});
});

it('retires elapsed voices and returns to the current vibe without a connected GM',async () => {
  await prisma.campaign.update({where:{id:campaignId},data:{currentVibe:'Day',vibeSettings:{
    periods:[{name:'Day',audio:fallback,hue:'#ffffff',filter:'none'}]}}});
  expect((await setCampaignAmbientAudio(io,campaignId,users[0],audioId,{loop:false,volume:0.36})).ok).toBe(true);
  const campaign = await prisma.campaign.findUniqueOrThrow({where:{id:campaignId}});
  expect(campaign.musicEndsAt).toBeInstanceOf(Date);
  const past = new Date(Date.now()-1000);
  await prisma.campaign.update({where:{id:campaignId},data:{musicEndsAt:past}});
  const grant = randomUUID();
  await prisma.campaignAmbientVoice.create({data:{campaignId,slot:1,assetId:audioId,startedAt:past,endsAt:past,
    revision:randomUUID(),grant,loop:false,volume:0.5,fadeMs:0,positionMs:0}});
  const base = '/api/campaigns/'+campaignId+'/ambience';
  expect((await player.get(base).expect(200)).body.voices).toEqual([]);
  await player.get(base+'/1/media/'+grant).set('Range','bytes=0-7').expect(404);
  await Promise.all([finishElapsedAudio(io),finishElapsedAudio(io)]);
  const settled = await prisma.campaign.findUniqueOrThrow({where:{id:campaignId}});
  expect(settled.musicEndsAt).toBeNull();
  expect(settled.vibeSettings).toMatchObject({atmosphereAudio:{assetId:fallback,volume:0.36,loop:true,paused:false}});
  const ended = await prisma.campaignAmbientVoice.findFirstOrThrow({where:{campaignId}});
  expect(ended).toMatchObject({startedAt:null,endsAt:null,positionMs:0});
  expect(ended.grant).not.toBe(grant);
  expect(emit.mock.calls.filter(([event,payload])=>event==='atmosphere.audio.updated' && payload.assetId===fallback)).toHaveLength(1);
});

it('falls silent when the new GM cannot offer the prior GM’s personal vibe',async () => {
  await prisma.campaign.update({where:{id:campaignId},data:{musicEndsAt:new Date(0),currentVibe:'Day',vibeSettings:{
    periods:[{name:'Day',audio:fallback,hue:'#ffffff',filter:'none'}],atmosphereAudio:{assetId:audioId,loop:false,paused:false}}}});
  await prisma.campaignMembership.updateMany({where:{campaignId,userId:users[0]},data:{role:'PLAYER'}});
  await prisma.campaignMembership.updateMany({where:{campaignId,userId:users[1]},data:{role:'GM'}});
  await finishElapsedAudio(io);
  const campaign = await prisma.campaign.findUniqueOrThrow({where:{id:campaignId}});
  expect(campaign.vibeSettings).toMatchObject({atmosphereAudio:null});
  expect(campaign.musicEndsAt).toBeNull();
});
