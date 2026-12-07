import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createTestCampaign,createTestUser,cleanupCampaigns,cleanupUsers,prisma,TEST_PASSWORD } from '../../__tests__/helpers/db';
import { wav } from '../../__tests__/helpers/wholeFiles';

const app=createTestApp(),gm=request.agent(app),display=request.agent(app);
let userId:string,campaignId:string,assetId:string,mapId:string,folder:string,root:string;
const traveler={id:'traveler',name:'Traveller',type:'player',layer:'token',visible:true,position:{x:1,y:1},size:{width:1,height:1}};
beforeAll(async()=>{
  const user=await createTestUser();userId=user.id;
  await gm.post('/api/auth/login').send({email:user.email,password:TEST_PASSWORD}).expect(200);
  campaignId=(await createTestCampaign(userId)).id;root='/api/campaigns/'+campaignId+'/tabletop';
  await prisma.campaignMembership.create({data:{userId,campaignId,role:'GM'}});
  folder=await mkdtemp(path.join(tmpdir(),'rr-display-'));const filePath=path.join(folder,'tone.wav');
  const bytes=wav();await writeFile(filePath,bytes);
  assetId=(await prisma.asset.create({data:{name:'Private recording',scope:'USER',type:'AUDIO',uploadedById:userId,
    filename:'tone.wav',originalName:'tone.wav',mimeType:'audio/wav',filePath,fileSize:bytes.length}})).id;
  const now=new Date();
  mapId=(await prisma.map.create({data:{campaignId,name:'Terrace',width:10,height:10,gridSize:50,feetPerSquare:5,tokens:[traveler],
    imageUrl:'',baseLayerUrl:'',annotations:[]}})).id;
  await prisma.campaign.update({where:{id:campaignId},data:{currentMapId:mapId,vibeSettings:{atmosphereAudio:{assetId,
    volume:0.5,loop:true,startedAt:now.getTime()},atmosphereMaster:{volume:0.6,revision:randomUUID()}}}});
  await prisma.campaignAmbientVoice.create({data:{campaignId,assetId,slot:1,volume:0.4,loop:true,fadeMs:0,
    startedAt:now,positionMs:0,revision:randomUUID(),grant:randomUUID()}});
  await prisma.mapSoundEmitter.create({data:{mapId,assetId,sourceKey:randomUUID(),name:'Private waterfall',
    column:2,row:2,spirit:false,radiusFeet:100,dampenWalls:false,enabled:true,volume:0.5,loop:true,windowSeconds:30,
    startedAt:now,grant:randomUUID(),revision:randomUUID()}});
});
afterAll(async()=>{
  await cleanupCampaigns([campaignId]);await prisma.asset.deleteMany({where:{id:assetId}});await cleanupUsers([userId]);
  if(folder) await rm(folder,{recursive:true,force:true});
});

it('streams the eligible mix to a paired screen, retiring sources as the public party changes',async()=>{
  const {body:{key}}=await gm.post(root+'/pair').expect(200);
  const auth='Bearer '+key;
  await gm.get(root+'/audio').expect(401);
  const reply=await display.get(root+'/audio').set('Authorization',auth).expect(200);
  expect(reply.headers['set-cookie'][0]).toMatch(/HttpOnly/);
  expect(reply.body.master).toBe(0.6);
  expect(reply.body.voices).toHaveLength(3);
  const manifest=JSON.stringify(reply.body);
  for(const secret of [assetId,mapId,userId,key,'Private recording','Private waterfall','zonePoints','filePath']) expect(manifest).not.toContain(secret);
  const urls:string[]=reply.body.voices.map((voice:{mediaUrl:string})=>voice.mediaUrl);
  for(const url of urls){
    await request(app).get(url).set('Range','bytes=0-3').expect(404);
    await display.get(url).set('Range','bytes=0-3').expect(206);
  }
  await prisma.map.update({where:{id:mapId},data:{tokens:[{...traveler,obscured:true}]}});
  const hidden=await display.get(root+'/audio').set('Authorization',auth).expect(200);
  expect(hidden.body.voices).toHaveLength(2);
  const remaining=new Set(hidden.body.voices.map((v:{mediaUrl:string})=>v.mediaUrl));
  await display.get(urls.find(url=>!remaining.has(url))!).expect(404);
  await display.get('/api/assets/audio/'+assetId).expect(401);
  await gm.post(root+'/pair').expect(200);
  await display.get(root+'/audio').set('Authorization',auth).expect(401);
  for(const url of urls)await display.get(url).expect(404);
});
