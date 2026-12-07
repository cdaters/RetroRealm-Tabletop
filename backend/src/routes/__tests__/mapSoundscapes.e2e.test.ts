import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { wav } from '../../__tests__/helpers/wholeFiles';

const app=createTestApp(),gm=request.agent(app),player=request.agent(app);
const users:string[]=[];
let campaignId:string,mapId:string,assetId:string,folder:string,route:string;
beforeAll(async()=>{
  for (const agent of [gm,player]) {
    const u=await createTestUser();users.push(u.id);
    await agent.post('/api/auth/login').send({email:u.email,password:TEST_PASSWORD}).expect(200);
  }
  campaignId=(await createTestCampaign(users[0])).id;
  await prisma.campaignMembership.createMany({data:[{campaignId,userId:users[0],role:'GM'},{campaignId,userId:users[1],role:'PLAYER'}]});
  folder=await mkdtemp(path.join(tmpdir(),'rr-scape-'));const filePath=path.join(folder,'bell.wav'),bytes=wav();await writeFile(filePath,bytes);
  assetId=(await prisma.asset.create({data:{type:'AUDIO',name:'Private bell',scope:'USER',uploadedById:users[0],
    filePath,filename:'bell.wav',originalName:'bell.wav',mimeType:'audio/wav',fileSize:bytes.length}})).id;
  mapId=(await prisma.map.create({data:{name:'Courtyard',campaignId,width:10,height:5,tokens:[],imageUrl:'',baseLayerUrl:'',annotations:[]}})).id;
  await prisma.campaign.update({where:{id:campaignId},data:{currentMapId:mapId,vibeSettings:{atmosphereEffect:'rain',
    atmosphereAudio:{assetId,volume:0.7,loop:true,startedAt:Date.now(),paused:false},atmosphereMaster:{volume:0.8,revision:randomUUID()}}}});
  await prisma.campaignAmbientVoice.create({data:{campaignId,slot:2,assetId,volume:0.3,loop:true,fadeMs:1000,positionMs:0,startedAt:new Date(),grant:randomUUID(),revision:randomUUID()}});
  await prisma.mapSoundEmitter.create({data:{mapId,assetId,sourceKey:randomUUID(),name:'Eaves',column:1,row:1,radiusFeet:20,volume:0.5,
    spirit:false,dampenWalls:false,zonePoints:[{x:0,y:0},{x:4,y:0},{x:0,y:4}],loop:true,enabled:true,windowSeconds:30,startedAt:new Date(),grant:randomUUID(),revision:randomUUID()}});
  route='/api/campaigns/'+campaignId+'/maps/'+mapId+'/soundscapes';
});
afterAll(async()=>{
  if(campaignId) await cleanupCampaigns([campaignId]);if(assetId) await prisma.asset.deleteMany({where:{id:assetId}});
  await cleanupUsers(users);if(folder) await rm(folder,{recursive:true,force:true});
});
it('captures privately without changing playback and applies a reviewed scene atomically',async()=>{
  const sceneKey=randomUUID(),capture={action:'capture',sceneKey,name:'Storm',revision:null};
  const voice=()=>prisma.campaignAmbientVoice.findFirstOrThrow({where:{campaignId}});
  const before=await voice();
  await player.get(route).expect(403);await player.put(route).send(capture).expect(403);
  await gm.put(route).send(capture).expect(204);expect(await voice()).toEqual(before);
  const scenes=async()=>(await gm.get(route)).body.soundscapes;
  const [saved]=await scenes();expect(saved.mix).toMatchObject({music:{assetId,playing:true},master:0.8,effect:'rain',
    layers:[{slot:2,volume:0.3,fadeMs:1000,playing:true}],sources:[{name:'Eaves',playing:true}]});
  await prisma.campaignAmbientVoice.update({where:{campaignId_slot:{campaignId,slot:2}},data:{volume:0.1}});
  await prisma.mapSoundEmitter.deleteMany({where:{mapId}});
  const apply={action:'apply',sceneKey,revision:saved.revision};
  const results=await Promise.all([gm.put(route).send(apply),gm.put(route).send(apply)]);
  expect(results.map(r=>r.status).sort()).toEqual([204,409]);
  const applied=await voice();expect(applied.volume).toBe(0.3);expect(applied.grant).not.toBe(before.grant);
  expect(await prisma.mapSoundEmitter.count({where:{mapId}})).toBe(1);
  const [updated]=await scenes();
  await rm(path.join(folder,'bell.wav'));
  await gm.put(route).send({...apply,revision:updated.revision}).expect(422);
  expect(await voice()).toEqual(applied);
  await prisma.campaign.update({where:{id:campaignId},data:{currentMapId:null}});
  await gm.put(route).send({...apply,revision:updated.revision}).expect(409);
});
