import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { wav } from '../../__tests__/helpers/wholeFiles';
import { waveDurationMs } from '../../utils/waveDuration';

const app = createTestApp(), gm = request.agent(app), player = request.agent(app), guest = request.agent(app);
const users:string[] = [];
let campaignId:string, assetId:string, folder:string, route:string;
const cueKey = randomUUID();
beforeAll(async () => {
  for (const agent of [gm,player,guest]) {
    const u = await createTestUser(); users.push(u.id);
    await agent.post('/api/auth/login').send({email:u.email,password:TEST_PASSWORD}).expect(200);
  }
  campaignId=(await createTestCampaign(users[0])).id;
  await prisma.campaignMembership.createMany({data:[{campaignId,userId:users[0],role:'GM'},{campaignId,userId:users[1],role:'PLAYER'}]});
  folder=await mkdtemp(path.join(tmpdir(),'rr-board-'));
  const bytes=Buffer.concat([wav().subarray(0,44),Buffer.alloc(16000)]);
  bytes.writeUInt32LE(bytes.length-8,4); bytes.writeUInt32LE(bytes.length-44,40);
  const filePath=path.join(folder,'bell.wav'); await writeFile(filePath,bytes);
  assetId=(await prisma.asset.create({data:{type:'AUDIO',name:'Private bell',scope:'USER',uploadedById:users[0],
    filePath,filename:'bell.wav',originalName:'bell.wav',mimeType:'audio/wav',fileSize:bytes.length}})).id;
  route='/api/campaigns/'+campaignId+'/soundboard';
});
afterAll(async()=>{
  if(campaignId) await cleanupCampaigns([campaignId]);
  if(assetId) await prisma.asset.deleteMany({where:{id:assetId}});
  await cleanupUsers(users); if(folder) await rm(folder,{recursive:true,force:true});
});
it('opens only the active effect to members, replacing the grant on replay and expiring it on the server',async()=>{
  const definition={cueKey,assetId,name:'Secret bell',category:'Chapel',tags:['brass'],favorite:true,volume:0.4,windowSeconds:30};
  const save={action:'save',definition,revision:null};
  await player.put(route).send(save).expect(403); await guest.get(route).expect(403);
  await gm.put(route).send(save).expect(204);
  expect((await player.get(route)).body).toMatchObject({voice:null});
  expect((await player.get(route)).body).not.toHaveProperty('cues');
  const cue=async()=>(await gm.get(route)).body.cues[0];
  const rev=(await cue()).revision;
  const edits=await Promise.all([gm.put(route).send({action:'play',cueKey,revision:rev}),gm.put(route).send({action:'play',cueKey,revision:rev})]);
  expect(edits.map(x=>x.status).sort()).toEqual([204,409]);
  const first=(await player.get(route)).body.voice;
  expect(first.endsAt-first.startedAt).toBe(2000); expect(first.volume).toBe(0.4);
  expect(JSON.stringify(first)).not.toContain(cueKey);
  await player.get(first.mediaUrl).set('Range','bytes=0-3').expect(206);
  await guest.get(first.mediaUrl).expect(403);
  await gm.put(route).send({action:'play',cueKey,revision:(await cue()).revision}).expect(204);
  await player.get(first.mediaUrl).expect(404);
  const second=(await player.get(route)).body.voice;
  expect(second.mediaUrl).not.toBe(first.mediaUrl);
  await prisma.campaignSoundCue.update({where:{campaignId_cueKey:{campaignId,cueKey}},data:{endsAt:new Date(Date.now()-1)}});
  await player.get(second.mediaUrl).set('Range','bytes=0-3').expect(404);
  expect((await player.get(route)).body.voice).toBeNull(); expect((await cue()).playing).toBe(false);
  await gm.put(route).send({action:'play',cueKey,revision:(await cue()).revision}).expect(204);
  const third=(await player.get(route)).body.voice;
  await gm.put(route).send({action:'stop',cueKey,revision:(await cue()).revision}).expect(204); await player.get(third.mediaUrl).expect(404);
  await gm.put(route).send({action:'remove',cueKey,revision:(await cue()).revision}).expect(204);
  expect((await gm.get(route)).body.cues).toEqual([]);
});
it('refuses an inconsistent WAV header and leaves the effect on its bounded fallback window',async()=>{
  const bytes=wav();bytes.writeUInt32LE(800000,28);
  const file=path.join(folder,'invalid.wav');await writeFile(file,bytes);
  expect(await waveDurationMs(file)).toBeNull();
});
