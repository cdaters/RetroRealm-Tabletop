import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser, prisma, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { createContentRegistry } from '../../game-systems/shadowdark/contentRegistry';
import { contentManifestSchema } from '../../game-systems/shadowdark/contentSchema';
import { takeMemberOut } from '../../services/campaignMembers';
import { gearLightAction, readGearLights } from '../../services/gearLights';
import type { GearLightCommand } from '../../validators/gearLights';
import { lightHolders, lightsForMap, managedLights } from '../../utils/mapLights';
import { loadLightClocks } from '../../services/lightClocks';
import { advanceExploration, soloRoundState } from '../../services/soloRounds';
import { toJson } from '../../utils/prisma-json';

const app = createTestApp();
const oldManifest = process.env.SHADOWDARK_CONTENT_MANIFEST;
const folder = mkdtempSync(join(tmpdir(), 'equipment-lights-'));
let campaign: string, map: string, owner: string, actor: string, receiver: string, first: string, second: string;
const holder = randomUUID(), target = randomUUID(), torch = randomUUID(), lantern = randomUUID(), oil = randomUUID();
let gmAgent: ReturnType<typeof request.agent>, player: ReturnType<typeof request.agent>, controller: ReturnType<typeof request.agent>;
let time = Date.now();
let workshopInventory: unknown;
const state = (user = actor, token = holder) => readGearLights(campaign,map,user,token);
const act = (command: GearLightCommand, user = actor) => gearLightAction(campaign,map,user,command,() => time);
const base = async (user = actor, tokenId = holder) => ({ tokenId, commandId: randomUUID(), characterVersion: (await state(user,tokenId)).characterVersion });
async function existing(sourceId: string, user = actor, token = holder) {
  const view = await state(user,token);
  const source = view.sources.find(s => s.id === sourceId)!;
  return { ...await base(user,token), sourceId, revision: source.revision, clockRevision: source.clockRevision };
}
const mapRow = () => prisma.map.findUniqueOrThrow({ where: { id: map } });
beforeAll(async () => {
  const gm = await createTestUser(), a = await createTestUser(), b = await createTestUser();
  owner = gm.id; actor = a.id; receiver = b.id;
  gmAgent = request.agent(app);
  await gmAgent.post('/api/auth/login').send({ email: gm.email, password: TEST_PASSWORD }).expect(200);
  player = request.agent(app); controller = request.agent(app);
  await player.post('/api/auth/login').send({ email: a.email, password: TEST_PASSWORD }).expect(200);
  await controller.post('/api/auth/login').send({ email: b.email, password: TEST_PASSWORD }).expect(200);
  campaign = (await createTestCampaign(owner, { gameSystem: 'SHADOWDARK' })).id;
  await prisma.campaignMembership.createMany({ data: [
    { campaignId: campaign, userId: owner, role:'GM' }, { campaignId: campaign,userId:actor,role:'PLAYER' },
    { campaignId:campaign,userId:receiver,role:'PLAYER' },
  ] });
  const defs = [
    { id:'workshop:equipment:splint',name:'Workshop taper',lightKind:'torch',capability:'light-source' },
    { id:'workshop:equipment:lamp',name:'Workshop lamp',lightKind:'lantern',capability:'light-source' },
    { id:'workshop:equipment:fuel',name:'Workshop oil',fuelType:'oil',capability:'fuel' },
  ].map(d => ({ ...d,revision:1,category:'equipment',slots:1 }));
  const manifest = contentManifestSchema.parse({ schemaVersion:1,personal:[],browserShareable:['workshop'],campaigns:{[campaign]:['workshop']},
    packs:[{id:'workshop',schemaVersion:1,version:1,name:'Workshop',attribution:'Synthetic',definitions:defs}] });
  process.env.SHADOWDARK_CONTENT_MANIFEST = join(folder,'manifest.json');
  writeFileSync(process.env.SHADOWDARK_CONTENT_MANIFEST,JSON.stringify(manifest));
  const registry = createContentRegistry(manifest);
  const inventory = defs.map((d,i) => ({ itemId:[torch,lantern,oil][i],name:d.name,quantity:[3,1,2][i],equipment:registry.browserChoice(campaign,d.id,1) }));
  workshopInventory = inventory;
  first = (await prisma.character.create({ data:{ name:'Workshop bearer',userId:owner,campaignId:campaign,gameSystem:'SHADOWDARK',data:toJson({characterName:'Workshop bearer',inventory}) } })).id;
  second = (await prisma.character.create({ data:{ name:'Receiver',userId:receiver,campaignId:campaign,gameSystem:'SHADOWDARK',data:{characterName:'Receiver'} } })).id;
  const tokens = [[holder,actor,first],[target,receiver,second]].map(([id,controlledBy,characterId],i) => ({ id,controlledBy,characterId,name:'Token '+i,
    position:{x:2+i,y:2},size:{width:1,height:1},visible:true,layer:'token',imageUrl:'',metadata:{},conditions:[],rotation:0 }));
  map = (await prisma.map.create({data:{ campaignId:campaign,name:'Geometry',fogEnabled:false,width:15,height:10,gridSize:50,imageUrl:'',baseLayerUrl:'',annotations:[],tokens }})).id;
  await prisma.campaign.update({where:{id:campaign},data:{currentMapId:map,status:'ACTIVE'}});
});

afterAll(async () => {
  if (oldManifest === undefined) delete process.env.SHADOWDARK_CONTENT_MANIFEST;
  else process.env.SHADOWDARK_CONTENT_MANIFEST = oldManifest;
  if (campaign) await cleanupCampaigns([campaign]);
  await cleanupUsers([owner,actor,receiver].filter(Boolean)); rmSync(folder,{recursive:true,force:true});
});

it('transfers the same sheet and its lit inventory without duplicating, resetting or losing a source', async () => {
  const sheet=await prisma.character.findUniqueOrThrow({where:{id:first}});
  const supply=randomUUID();
  const inventory=(sheet.data as {inventory:{itemId:string}[]}).inventory.map((item,i)=>({...item,itemId:i===0?supply:randomUUID()}));
  const copy=await prisma.character.create({data:{userId:actor,campaignId:campaign,gameSystem:'SHADOWDARK',
    name:'Second keeper',data:toJson({characterName:'Second keeper',inventory})}});
  const row=await mapRow();
  const piece={...(row.tokens as unknown as Record<string,unknown>[])[0],id:randomUUID(),characterId:copy.id,controlledBy:actor};
  const testMap=await prisma.map.create({data:{name:'Handoff workshop',imageUrl:row.imageUrl,baseLayerUrl:row.baseLayerUrl,
    width:row.width,height:row.height,gridSize:row.gridSize,campaignId:campaign,annotations:[],tokens:toJson([piece])}});
  await prisma.campaign.update({where:{id:campaign},data:{currentMapId:testMap.id}});
  const equipment=`/api/campaigns/${campaign}/maps/${testMap.id}/gear-lights`;
  const read=(user:string)=>readGearLights(campaign,testMap.id,user,piece.id);
  const lit=await player.post(equipment).send({tokenId:piece.id,commandId:randomUUID(),characterVersion:(await read(actor)).characterVersion,
    action:'light',itemId:supply,mode:'shared'}).expect(200);
  const lightId=lit.body.lightId;
  const before=await read(actor);
  const stored=await prisma.character.findUniqueOrThrow({where:{id:copy.id}});
  const route=`/api/campaigns/${campaign}/character-handoffs`;
  const setup={characterId:copy.id,toUserId:receiver};
  await player.post(route).send(setup).expect(403);
  const offered=await gmAgent.post(route).send(setup).expect(201);
  expect((await player.get(route).expect(200)).body.offers).toHaveLength(0);
  expect((await controller.get(route).expect(200)).body.offers).toContainEqual({id:offered.body.id,name:copy.name});
  const answer=route+'/'+offered.body.id+'/answer';
  await player.post(answer).send({accept:true}).expect(404);
  await controller.post(answer).send({accept:true}).expect(204);
  await controller.post(answer).send({accept:true}).expect(404);
  const updated=await prisma.character.findUniqueOrThrow({where:{id:copy.id}});
  expect(updated.userId).toBe(receiver);
  expect(updated.data).toEqual(stored.data);
  expect((await read(receiver)).sources.find(s=>s.id===lightId)?.deadline)
    .toBe(before.sources.find(s=>s.id===lightId)?.deadline);
  await player.get(equipment+'/'+piece.id).expect(403);
  const after=await read(receiver), source=after.sources.find(s=>s.id===lightId)!;
  await controller.post(equipment).send({action:'douse',sourceId:lightId,revision:source.revision,clockRevision:source.clockRevision,characterVersion:after.characterVersion,
    commandId:randomUUID(),tokenId:piece.id}).expect(200);
  await prisma.campaign.update({where:{id:campaign},data:{currentMapId:map}});
});

it('conserves supplies, source identity and deadlines across retries, movement, transfers, expiration and oil replacement', async () => {
  const address = `/api/campaigns/${campaign}/maps/${map}/gear-lights`;
  await controller.get(address+'/'+holder).expect(403);
  const enabled = process.env.SHADOWDARK_CONTENT_MANIFEST!;
  const realManifest = readFileSync(enabled,'utf8');
  writeFileSync(enabled,JSON.stringify({...JSON.parse(realManifest),browserShareable:[]}));
  expect((await state()).supplies).toHaveLength(0);
  await expect(act({...await base(),action:'light',itemId:torch,mode:'shared'})).rejects.toThrow('approved');
  writeFileSync(enabled,realManifest);
  await player.get(address+'/'+holder).expect(200);
  await player.put(address.replace('gear-lights','gear-light-policy')).send({independent:true}).expect(403);
  await controller.post(address).send({...await base(),action:'light',itemId:torch,mode:'shared'}).expect(403);
  const prior = await base();
  const light: GearLightCommand = { ...prior, action:'light',itemId:torch,mode:'shared' };
  const [one,two] = await Promise.all([act(light),act(light)]);
  expect(one.lightId).toBe(two.lightId);
  const sourceId = one.lightId;
  const read = await state();
  expect(read.itemSlots).toBe(6);
  expect(read.sources[0]).toMatchObject({ sharedClock: true, radiusSquares: expect.any(Number) });
  expect(read.sources[0].radiusSquares).toBeGreaterThan(0);
  expect(read.supplies.find(s => s.itemId === torch)?.quantity).toBe(2);
  const deadline = read.sources[0].deadline!;
  expect(deadline).toBe(time+3600000);
  await expect(act({...light,commandId:randomUUID()})).rejects.toThrow('changed');
  const previous = await base();
  await expect(act({...previous,action:'light',itemId:torch,mode:'independent'})).rejects.toThrow('approval');
  const manual = {characterName:'Overwrite',inventory:[]};
  await player.put('/api/characters/'+first).send({ data:manual,updatedAt:previous.characterVersion }).expect(403);
  await gmAgent.put('/api/characters/'+first).send({ data:manual,updatedAt:previous.characterVersion }).expect(409);
  const unchanged = await gmAgent.get('/api/characters/'+first).expect(200);
  await gmAgent.put('/api/characters/'+first).send({data:{...unchanged.body.character.data,characterName:'Still carrying it'},updatedAt:previous.characterVersion}).expect(200);
  await expect(act({...light, itemId:lantern})).rejects.toThrow('already used');
  const wall = {id:randomUUID(),type:'wall',x1:150,x2:150,y1:350,y2:400};
  await prisma.map.update({where:{id:map},data:{wallSegments:[wall]}});
  await expect(act({...await existing(sourceId),action:'transfer',targetTokenId:target})).rejects.toThrow('nearby visible recipient');
  expect((await state()).recipients).toHaveLength(0);
  await prisma.map.update({where:{id:map},data:{wallSegments:[{...wall,type:'door-open'}]}});
  expect((await state()).recipients.map(t=>t.id)).toContain(target);
  const original = await mapRow();
  const moving = [...lightHolders(original.tokens).values()];
  moving[0].position.x += 1;
  await prisma.map.update({where:{id:map},data:{tokens:toJson(moving)}});
  const moved = await mapRow();
  const projected = lightsForMap(moved,await loadLightClocks([moved]),false,false,time);
  expect(projected[0]).toMatchObject({ id:sourceId,x:175 });
  expect(projected[0]).not.toHaveProperty('management');
  await act({...await existing(sourceId),action:'drop'});
  expect((await state()).itemSlots).toBe(5);
  const pickup = { ...await existing(sourceId), action:'pickup' as const };
  expect((await state()).sources.find(s => s.id === sourceId)?.position).toMatchObject({ x:175 });
  await prisma.map.update({ where:{ id:map }, data:{ fogEnabled:true } });
  expect((await state()).sources.some(s => s.id === sourceId)).toBe(false);
  await expect(act(pickup)).rejects.toThrow('beyond reach');
  await prisma.map.update({ where:{ id:map }, data:{ fogEnabled:false } });
  await act({...await existing(sourceId),action:'pickup'});
  await act({...await existing(sourceId),action:'transfer',targetTokenId:target});
  const received = await state(receiver,target);
  expect(received.sources[0]).toMatchObject({id:sourceId,held:true,deadline});
  expect(received.itemSlots).toBe(1);
  await expect(act({...await base(),sourceId,revision:received.sources[0].revision,action:'douse'})).rejects.toThrow('does not hold');
  expect(await takeMemberOut(campaign,receiver,'left')).toBeNull();
  const ground=(await state()).sources.find(s=>s.id===sourceId);
  expect(ground).toMatchObject({held:false,deadline});
  await act({...await existing(sourceId),action:'pickup'});
  time=deadline+1;
  await act({...await existing(sourceId),action:'discard'});
  expect((await prisma.character.findUniqueOrThrow({where:{id:second}})).data).toMatchObject({inventory:[]});
  for (let i=0;i<2;i++) {
    const lit=await act({...await base(),action:'light',itemId:torch,mode:'shared'});
    await act({...await existing(lit.lightId),action:'douse'});
  }
  await expect(act({...await base(),action:'light',itemId:torch,mode:'shared'})).rejects.toThrow('unused');
  const lit = await act({...await base(),action:'light',itemId:lantern,oilItemId:oil,mode:'shared'});
  const lamp=lit.lightId;
  const active=(await state()).sources.find(s=>s.id===lamp)!;
  expect((await state()).supplies.find(s=>s.itemId===oil)?.quantity).toBe(1);
  await act({...await existing(lamp),action:'cover'});
  expect((await state()).sources[0]).toMatchObject({enabled:false,deadline:active.deadline});
  await act({...await existing(lamp),action:'uncover'});
  await expect(act({...await existing(lamp),action:'refuel',oilItemId:oil})).rejects.toThrow('no fuel left');
  expect((await state()).supplies.find(s=>s.itemId===oil)?.quantity).toBe(1);
  time=active.deadline!+1;
  await act({...await existing(lamp),action:'refuel',oilItemId:oil});
  expect((await state()).supplies.find(s=>s.itemId===oil)).toBeUndefined();
  await act({...await existing(lamp),action:'relight',mode:'shared'});
  expect((await prisma.gearLightItem.findUniqueOrThrow({where:{sourceId:lamp}})).itemId).toBe(lantern);
  await act({...await existing(lamp),action:'stow'});
  expect((await state()).supplies.find(s=>s.itemId===lantern)?.quantity).toBe(1);
  expect(managedLights((await mapRow()).lights)).toHaveLength(0);
  await prisma.campaignMembership.update({where:{userId_campaignId:{userId:actor,campaignId:campaign}},data:{role:'SPECTATOR'}});
  await expect(act(light)).rejects.toThrow('unavailable');
});


it('spends one round for a shared torch and covered lantern, preserving fuel on the ground and through relighting', async () => {
  await prisma.campaignMembership.update({
    where: { userId_campaignId: { userId: actor, campaignId: campaign } }, data: { role: 'PLAYER' },
  });
  await prisma.character.update({
    where: { id: first }, data: { data: toJson({ characterName: 'Workshop bearer', inventory: workshopInventory }) },
  });
  await prisma.campaign.update({ where: { id: campaign }, data: { soloWorkspaceEnabled: true } });
  await soloRoundState(campaign, true);
  const taper = (await act({ ...await base(), action: 'light', itemId: torch, mode: 'shared' })).lightId;
  const lamp = (await act({ ...await base(), action: 'light', itemId: lantern, oilItemId: oil, mode: 'shared' })).lightId;
  const read = async (id: string) => (await state()).sources.find(source => source.id === id);
  expect(await read(taper)).toMatchObject({ remainingRounds: 10, deadline: null });
  expect((await state()).supplies.find(row => row.itemId === torch)?.quantity).toBe(2);
  expect((await state()).supplies.find(row => row.itemId === oil)?.quantity).toBe(1);
  await act({ ...await existing(lamp), action: 'cover' });
  await act({ ...await existing(taper), action: 'drop' });
  const firstRound = await advanceExploration(campaign, 0);
  expect(firstRound.clockIds).toHaveLength(1);
  expect(await read(taper)).toMatchObject({ held: false, remainingRounds: 9 });
  expect(await read(lamp)).toMatchObject({ enabled: false, remainingRounds: 9 });
  await act({ ...await existing(taper), action: 'pickup' });
  await act({ ...await existing(lamp), action: 'uncover' });
  await act({ ...await existing(lamp), action: 'douse' });
  await advanceExploration(campaign, 1);
  expect(await read(lamp)).toMatchObject({ lit: false, remainingRounds: 9 });
  expect(await read(taper)).toMatchObject({ lit: true, remainingRounds: 8 });
  await act({ ...await existing(lamp), action: 'relight', mode: 'independent' }, owner);
  const separate = await advanceExploration(campaign, 2);
  expect(separate.clockIds).toHaveLength(2);
  expect(await read(lamp)).toMatchObject({ lit: true, remainingRounds: 8 });
  expect(await read(taper)).toMatchObject({ lit: true, remainingRounds: 7 });
});
