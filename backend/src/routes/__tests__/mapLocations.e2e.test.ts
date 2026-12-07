import { promises as fs } from 'node:fs';
import * as roomScenes from '../../services/roomCollectionScenes';
import * as roomArtwork from '../../services/roomCollectionArtwork';
import * as roomDocuments from '../../services/roomCollectionDocuments';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';

const app = createTestApp();
const gm = request.agent(app);
const player = request.agent(app);
let campaignId: string;
let gmId: string;
let playerId: string;
let mapId: string;
let preparedId: string;
let privatePath: string;
let publicPath: string;

beforeAll(async () => {
  const keeper = await createTestUser();
  const viewer = await createTestUser();
  gmId = keeper.id;
  playerId = viewer.id;
  campaignId = (await createTestCampaign(gmId, { name: 'The Slate Works' })).id;
  const makeMap = (name: string) => prisma.map.create({
    data: { campaignId, name, width: 10, height: 8, gridSize: 50, imageUrl: '', baseLayerUrl: '', tokens: [], annotations: [] },
  });
  [mapId, preparedId] = (await Promise.all([makeMap('Works'), makeMap('Prepared annex')])).map(map => map.id);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  await prisma.campaignMembership.createMany({ data: [
    { campaignId, userId: gmId, role: 'GM' },
    { campaignId, userId: playerId, role: 'PLAYER' },
  ] });
  await gm.post('/api/auth/login').send({ email: keeper.email, password: TEST_PASSWORD }).expect(200);
  await player.post('/api/auth/login').send({ email: viewer.email, password: TEST_PASSWORD }).expect(200);
  const root = `/api/campaigns/${campaignId}/maps/${mapId}`;
  privatePath = root + '/keyed-locations';
  publicPath = root + '/location-discoveries';
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId, playerId]);
});

it('stores locked room details and shares only the reviewed snapshot on the active map', async () => {
  const id = randomUUID();
  const room = {
    number: 1, title: 'Private Vault', x: 110, y: 140,
    details: { description: 'A hidden door.', notes: 'GM secret phrase', readAloud: 'A bare landing',
      hazards: 'Loose stone', traps: 'Tripwire', secrets: 'Trap lever', treasure: 'Personal cache',
      encounters: 'Hidden sentinel', status: 'prepared', document: null, artworkId: null, relatedIds: [] },
  };
  const save = { action: 'save', id, revision: null, room };
  await player.post(privatePath).send(save).expect(403);
  await player.get(privatePath).expect(403);
  await gm.post(privatePath).send({ ...save, room: { ...room, x: 500 } }).expect(400);
  await gm.post(privatePath).send(save).expect(200);
  await gm.post(privatePath).send({ ...save, id: randomUUID() }).expect(409);
  await player.get(publicPath).expect(200, { discoveries: [] });
  await gm.post(privatePath).send({ action: 'share', id, revision: 0,
    discovery: { title: 'Landing', text: 'A slanted tile leads into the hall.' },
  }).expect(200);

  await player.get(publicPath).expect(200, {
    discoveries: [{ id, title: 'Landing', text: 'A slanted tile leads into the hall.' }],
  });
  const gmOnly = (await gm.get(privatePath).expect(200)).body;
  expect(gmOnly.locations[0].details).toMatchObject({ secrets: 'Trap lever', encounters: 'Hidden sentinel' });
  const map = (await player.get(publicPath.replace('/location-discoveries', '')).expect(200)).body;
  const serialized = JSON.stringify(map);
  expect(serialized).not.toContain('Private Vault');
  expect(serialized).not.toContain('GM secret phrase');

  await gm.post(privatePath).send({ ...save, revision: 0 }).expect(409);
  await gm.post(privatePath).send({ ...save, revision: 1, room: { ...room, title: 'Renamed private vault' } }).expect(200);
  await player.get(publicPath).expect(200, {
    discoveries: [{ id, title: 'Landing', text: 'A slanted tile leads into the hall.' }],
  });
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: preparedId } });
  await player.get(publicPath).expect(404);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  await gm.post(privatePath).send({ action: 'retract', id, revision: 2 }).expect(200);
  await player.get(publicPath).expect(200, { discoveries: [] });

  const neighbor = randomUUID();
  await gm.post(privatePath).send({ ...save, id: neighbor, room: {
    ...room, number: 2, details: { ...room.details, relatedIds: [id] },
  } }).expect(200);
  await gm.post(privatePath).send({ action: 'delete', id, revision: 3 }).expect(200);
  const latest = (await gm.get(privatePath).expect(200)).body.locations;
  expect(latest).toHaveLength(1);
  expect(latest[0]).toMatchObject({ id: neighbor, revision: 1, details: { relatedIds: [] } });
});

it('imports linked rooms and prepared treasure into an independent map after GM review', async () => {
  const sourceId = randomUUID(), relatedId = randomUUID();
  const details = { description: '', readAloud: '', notes: 'Private wheel', hazards: '', traps: '', secrets: 'Copper latch',
    encounters: '', treasure: '', status: 'visited', document: null, artworkId: null, relatedIds: [] };
  const make = async (id: string, number: number, relatedIds: string[]) => gm.post(privatePath).send({
    action: 'save', id, revision: null, room: { title: 'Copper room ' + number, number, x: 50, y: 100, details: { ...details, relatedIds } },
  }).expect(200);
  await make(relatedId, 41, []);
  await make(sourceId, 42, [relatedId]);
  await gm.post(privatePath).send({ action: 'share', id: sourceId, revision: 0, discovery: { title: 'Door', text: 'Previously revealed.' } }).expect(200);
  const contents = { notes: '', quality: null, coins: { gp: 2, cp: 3, sp: 1 }, items: [] };
  await prisma.treasureParcel.create({ data: { campaignId, name: 'Copper gears', locationId: sourceId, contents } });
  const cmd = { action: 'export', key: 'copper-workshop', selected: [sourceId], includeTreasure: true,
    metadata: { title: 'Copper Workshop', author: 'Synthetic', attribution: 'Original fixtures', version: 1 } };
  const endpoint = privatePath + '/collection';
  const dest = endpoint.replace(mapId, preparedId);
  await player.post(endpoint).send(cmd).expect(403);
  await request(app).post(endpoint).send(cmd).expect(401);
  const { file } = (await gm.post(endpoint).send(cmd).expect(200)).body;
  expect(file.rooms).toHaveLength(2);
  expect(file.parcels).toHaveLength(1);
  expect(JSON.stringify(file)).not.toContain('Previously revealed.');
  const inspect = { action: 'preview', file, selected: [sourceId], includeTreasure: true };
  await gm.post(dest).send({ ...inspect, file: { ...file, key: 'changed' } }).expect(400);
  const noTreasure = (await gm.post(dest).send({ ...inspect, includeTreasure: false }).expect(200)).body;
  expect(noTreasure.resources).toHaveLength(2);
  const plan = (await gm.post(dest).send(inspect).expect(200)).body;
  expect(plan.resources).toContainEqual(expect.objectContaining({ title: 'Copper room 41', dependency: true }));
  const write = { ...inspect, action: 'import', review: plan.review };
  await player.post(dest).send(write).expect(403);
  await gm.post(dest).send({ ...write, review: 'a'.repeat(64) }).expect(409);
  expect(await prisma.mapLocation.count({ where: { mapId: preparedId, number: 42 } })).toBe(0);
  const simultaneous = await Promise.all([gm.post(dest).send(write), gm.post(dest).send(write)]);
  expect(simultaneous.map(res => res.status).sort()).toEqual([200, 409]);
  const copies = await prisma.mapLocation.findMany({ where: { mapId: preparedId, number: { in: [41, 42] } }, orderBy: { number: 'asc' } });
  expect(copies).toHaveLength(2);
  expect(copies[1]).toMatchObject({ published: null, details: { status: 'prepared', relatedIds: [copies[0].id], secrets: 'Copper latch' } });
  expect(copies[1].id).not.toBe(sourceId);
  expect(await prisma.treasureParcel.count({ where: { campaignId, locationId: copies[1].id } })).toBe(1);
  const repeat = (await gm.post(dest).send(inspect).expect(200)).body;
  expect(repeat.resources.every((r: { status: string }) => r.status === 'installed')).toBe(true);
  await prisma.mapLocation.update({ where: { id: copies[1].id }, data: { title: 'Local edit' } });
  const conflict = (await gm.post(dest).send(inspect).expect(200)).body;
  expect(conflict.problem).toBeTruthy();
  const parcelCopy = await prisma.treasureParcel.findFirstOrThrow({ where: { locationId: copies[1].id } });
  await prisma.treasureParcel.update({ where: { id: parcelCopy.id }, data: { name: 'Local gears' } });
  await prisma.mapLocation.update({ where: { id: copies[1].id }, data: {
    details: { ...details, relatedIds: [copies[0].id], status: 'completed' },
    published: { title: 'Still shared', text: 'Already known' },
  } });
  const latest = (await gm.post(dest).send(inspect).expect(200)).body;
  const changed = latest.resources.filter((r: { comparison?: string }) => r.comparison);
  expect(changed).toHaveLength(2);
  const choices = changed.map((r: { kind: string; comparison: string }) => ({
    comparison: r.comparison, use: r.kind === 'Room' ? 'incoming' : 'local',
  }));
  const review = (await gm.post(dest).send({ ...inspect, choices }).expect(200)).body;
  expect(review).toMatchObject({ problem: null, updated: 1 });
  await prisma.treasureParcel.update({ where: { id: parcelCopy.id }, data: { revision: { increment: 1 } } });
  await gm.post(dest).send({ ...write, review: review.review, choices }).expect(409);
  expect((await prisma.mapLocation.findUniqueOrThrow({ where: { id: copies[1].id } })).title).toBe('Local edit');
  const fresh = (await gm.post(dest).send(inspect).expect(200)).body;
  const resolved = fresh.resources.filter((r: { comparison?: string }) => r.comparison)
    .map((r: { comparison: string }) => ({ comparison: r.comparison, use: 'incoming' }));
  const both = (await gm.post(dest).send({ ...inspect, choices: resolved }).expect(200)).body;
  const apply = { ...write, review: both.review, choices: resolved };
  await player.post(dest).send(apply).expect(403);
  const updated = (await gm.post(dest).send(apply).expect(200)).body;
  expect(updated).toMatchObject({ updated: 2, added: 0 });
  await gm.post(dest).send(apply).expect(409);
  expect(await prisma.mapLocation.findUniqueOrThrow({ where: { id: copies[1].id } })).toMatchObject({
    title: 'Copper room 42', revision: 1, details: { status: 'completed' }, published: { title: 'Still shared', text: 'Already known' },
  });
  expect(await prisma.treasureParcel.findUniqueOrThrow({ where: { id: parcelCopy.id } })).toMatchObject({ name: 'Copper gears', revision: 2 });
  expect((await prisma.mapLocation.findUniqueOrThrow({ where: { id: sourceId } })).title).toBe('Copper room 42');
});

it('carries one private Markdown document for two headings, cleans a failed import and protects local edits', async () => {
  const document = { name: 'Furnace notebook', format: 'md', scope: 'USER', content: '# Furnace\nBehind the grate.\n## Bell\nA quiet chime.' };
  const original = (await gm.post('/api/assets/documents').send(document).expect(201)).body.asset;
  const ids = [randomUUID(), randomUUID()];
  const details = { status: 'prepared', description: '', readAloud: '', notes: '', hazards: '', traps: '', secrets: '',
    encounters: '', treasure: '', artworkId: null, relatedIds: [] };
  for (let n = 0; n < 2; n++) {
    await gm.post(privatePath).send({ action:'save', id: ids[n], revision:null, room:{ number:65+n,title:'Furnace '+n,x:100,y:100,
      details:{ ...details,document:{ id:original.id,heading:n ? 'Bell' : 'Furnace' },relatedIds:n ? [ids[0]] : [] } } }).expect(200);
  }
  const src = privatePath+'/collection', dest = src.replace(mapId,preparedId);
  const exportCmd = {action:'export',selected:[ids[1]],key:'furnace',metadata:{title:'Furnace',author:'Workshop',attribution:'Original',version:1},includeTreasure:false};
  await gm.post(src).send(exportCmd).expect(400);
  const {file} = (await gm.post(src).send({...exportCmd,includeDocuments:true}).expect(200)).body;
  expect(file.formatVersion).toBe(3);
  // The library reader uses the verified storage format even after a misleading upload name.
  await prisma.asset.update({where:{id:original.id},data:{originalName:'Workshop handout.pdf'}});
  const renamed = (await gm.post(src).send({...exportCmd,includeDocuments:true}).expect(200)).body.file;
  expect(renamed.documents[0].format).toBe('md');
  expect(file.documents).toHaveLength(1);
  const preview = {action:'preview',file,includeTreasure:false,selected:[ids[1]]};
  const {review,resources} = (await gm.post(dest).send(preview).expect(200)).body;
  expect(resources).toContainEqual({kind:'Document',title:document.name,status:'new',dependency:true});
  const count = () => prisma.asset.count({where:{type:'DOCUMENT',uploadedById:gmId,name:document.name}});
  expect(await count()).toBe(1);
  const write = {...preview,action:'import',review};
  const create = roomDocuments.importRoomDocument;
  let temporary = '';
  const failure = jest.spyOn(roomDocuments,'importRoomDocument').mockImplementationOnce(async (...args) => {
    await create(...args);
    temporary = args[4][0];
    throw new Error('Simulated storage interruption');
  });
  try { await gm.post(dest).send(write).expect(500); } finally { failure.mockRestore(); }
  expect(await count()).toBe(1);
  expect(temporary).toBeTruthy();
  await expect(fs.access(temporary)).rejects.toMatchObject({code:'ENOENT'});
  expect(await gm.post(dest).send(write).expect(200).then(r=>r.body.added)).toBe(3);
  const rooms=(await gm.get(privatePath.replace(mapId,preparedId)).expect(200)).body.locations.filter((r:{number:number})=>r.number>=65);
  expect(rooms.map((r:{details:{document:{heading:string}}})=>r.details.document.heading)).toEqual(['Furnace','Bell']);
  const copy=rooms[0].details.document.id;
  expect(copy).toBe(rooms[1].details.document.id);
  expect(copy).not.toBe(original.id);
  expect((await gm.get('/api/assets/documents/'+copy).expect(200)).text).toBe(document.content);
  await player.get('/api/assets/documents/'+copy).expect(404);
  expect(await prisma.campaignDocument.count({where:{assetId:copy}})).toBe(0);
  await gm.post(dest).send(write).expect(409);
  const localRoomId = rooms[1].id;
  const forward = {...exportCmd, includeDocuments:true, selected:[localRoomId]};
  const relayed = (await gm.post(dest).send(forward).expect(200)).body.file;
  expect(relayed.formatVersion).toBe(4);
  expect(relayed.origins).toHaveLength(3);
  const back = await gm.post(src).send({action:'preview',file:relayed,includeTreasure:false}).expect(200);
  expect(back.body.problem).toBeNull();
  expect(back.body.resources.map((r:{status:string})=>r.status)).toEqual(['installed','installed','installed']);
  // A previously imported collection can learn its source from the original file.
  await prisma.mapCollectionOrigin.deleteMany({where:{mapId:preparedId,localId:copy}});
  const legacy = await gm.post(dest).send(preview).expect(200);
  expect(legacy.body.recordOrigins).toBe(1);
  const repaired = await gm.post(dest).send({...write,review:legacy.body.review}).expect(200);
  expect(repaired.body.added).toBe(0);
  expect((await gm.post(dest).send(preview).expect(200)).body.recordOrigins).toBe(0);
  const edit = await prisma.asset.findUniqueOrThrow({where:{id:copy}});
  await fs.writeFile(edit.filePath,'# Bell\nLocal change');
  expect((await gm.post(dest).send(preview).expect(200)).body.problem).toBeTruthy();
  expect((await gm.get('/api/assets/documents/'+original.id).expect(200)).text).toBe(document.content);
  for (const id of [original.id,copy]) {
    const asset = await prisma.asset.delete({where:{id}});
    await fs.rm(asset.filePath,{force:true});
  }
});

it('copies a prepared encounter, its creature and NPC template without carrying placement state', async () => {
  const statBlock = { ac:12, speed:'near', hpMax:4, abilities:{str:10,dex:10,con:10,int:10,wis:10,cha:10} };
  const creature = await prisma.creatureTemplate.create({data:{campaignId,createdById:gmId,name:'Glass ward',statBlock,source:'custom'}});
  const template = await prisma.tokenTemplate.create({data:{campaignId,createdById:gmId,name:'Workshop hound',type:'npc',statBlock,notes:'Hidden winding key'}});
  const group = await prisma.encounterGroup.create({data:{campaignId,name:'Evening watch',description:'A quiet patrol',members:[
    {kind:'creature',sourceId:creature.id,name:'Ward',quantity:'1',offset:{x:0,y:0},hidden:true},
    {kind:'template',sourceId:template.id,name:'Hound',quantity:'1',offset:{x:1,y:0},hidden:false},
  ]}});
  const room = await prisma.mapLocation.create({data:{mapId,encounterGroupId:group.id,number:91,title:'Watch room',x:100,y:100,
    details:{status:'prepared',description:'',readAloud:'',notes:'',hazards:'',traps:'',secrets:'',encounters:'',treasure:'',artworkId:null,document:null,relatedIds:[]}}});
  const src = privatePath+'/collection', dest=src.replace(mapId,preparedId);
  const cmd={action:'export',selected:[room.id],key:'evening-watch',includeTreasure:true,metadata:{title:'Evening watch',author:'Workshop',attribution:'Original',version:1}};
  await gm.post(src).send(cmd).expect(400);
  const { file } = (await gm.post(src).send({...cmd,includeEncounters:true}).expect(200)).body;
  expect(file.formatVersion).toBe(5);
  const preview={action:'preview',file,includeTreasure:true,selected:[room.id]};
  await player.post(dest).send(preview).expect(403);
  const result=(await gm.post(dest).send(preview).expect(200)).body;
  expect(result.resources.map((r:{kind:string})=>r.kind).sort()).toEqual(['Creature','Encounter','NPC template','Room']);
  const placeUrl=privatePath.replace(mapId,preparedId).replace('keyed-locations','encounters');
  const receiptCount=()=>prisma.encounterPlacement.count({where:{mapId:preparedId}});
  const before=await receiptCount();
  await gm.post(dest).send({...preview,action:'import',review:result.review}).expect(200);
  expect(await receiptCount()).toBe(before);
  const restored=await prisma.mapLocation.findFirstOrThrow({where:{mapId:preparedId,number:91}});
  expect(restored.encounterGroupId).not.toBe(group.id);
  const imported=await prisma.encounterGroup.findUniqueOrThrow({where:{id:restored.encounterGroupId!}});
  const restoredMembers=imported.members as unknown as {kind:string;sourceId:string}[];
  expect(restoredMembers.map(m=>m.sourceId)).not.toContain(creature.id);
  expect(restoredMembers.map(m=>m.sourceId)).not.toContain(template.id);
  const second=(await gm.post(dest).send(preview).expect(200)).body;
  expect(second.problem).toBeNull();
  expect(second.resources.every((r:{status:string})=>r.status==='installed')).toBe(true);
  const command={id:imported.id,anchor:{x:2,y:2}};
  const plan=(await gm.post(placeUrl).send({...command,action:'preview'}).expect(200)).body;
  const place={...command,action:'place',faces:plan.faces,digest:plan.digest,requestId:randomUUID()};
  const placed=(await gm.post(placeUrl).send(place).expect(200)).body;
  expect(placed.tokenIds).toHaveLength(2);
  expect((await gm.post(placeUrl).send(place).expect(200)).body.tokenIds).toEqual(placed.tokenIds);
  expect(await receiptCount()).toBe(before+1);
  await prisma.encounterGroup.update({where:{id:imported.id},data:{description:'Local watch',revision:{increment:1}}});
  const conflict = (await gm.post(dest).send(preview).expect(200)).body;
  const encounter = conflict.resources.find((r:{kind:string})=>r.kind==='Encounter');
  expect(encounter.changes).toEqual([{field:'description',local:'Local watch',incoming:group.description}]);
  for (const use of ['local','incoming']) {
    const choices = [{comparison:encounter.comparison,use}];
    const reviewed = (await gm.post(dest).send({...preview,choices}).expect(200)).body;
    expect(reviewed.problem).toBeNull();
    await gm.post(dest).send({...preview,choices,action:'import',review:reviewed.review}).expect(200);
    expect((await prisma.encounterGroup.findUniqueOrThrow({where:{id:imported.id}})).description)
      .toBe(use==='local' ? 'Local watch' : group.description);
  }
  expect(await receiptCount()).toBe(before+1);
  await prisma.tokenTemplate.update({where:{id:restoredMembers[1].sourceId},data:{notes:'Edited at this table'}});
  expect((await gm.post(dest).send(preview).expect(200)).body.resources).toContainEqual({
    kind:'NPC template',title:template.name,status:'conflict',dependency:true,
  });
  expect((await prisma.tokenTemplate.findUniqueOrThrow({where:{id:template.id}})).notes).toBe('Hidden winding key');
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const art = async (kind:string) => (await gm.post('/api/assets/upload').field('type',kind).field('scope','USER')
    .attach('file',picture,'Copper fixture.png').expect(201)).body.asset;
  const roomPicture=await art('MAP'), tokenPicture=await art('TOKEN');
  await prisma.mapLocation.update({where:{id:room.id},data:{details:{...room.details as Record<string,string>,artworkId:roomPicture.id}}});
  await prisma.tokenTemplate.update({where:{id:template.id},data:{imageUrl:'/api/assets/tokens/'+tokenPicture.id}});
  await prisma.creatureTemplate.update({where:{id:creature.id},data:{imageUrl:tokenPicture.id}});
  await gm.post(src).send({...cmd,includeEncounters:true}).expect(400);
  const illustrated=(await gm.post(src).send({...cmd,includeEncounters:true,includeArtwork:true}).expect(200)).body.file;
  expect(illustrated.formatVersion).toBe(6);
  expect(illustrated.pictures).toHaveLength(2);
  const third=await prisma.map.create({data:{campaignId,name:'Illustrated annex',width:10,height:8,gridSize:50,imageUrl:'',baseLayerUrl:'',tokens:[],annotations:[]}});
  const destination=src.replace(mapId,third.id);
  const review=(await gm.post(destination).send({...preview,file:illustrated}).expect(200)).body;
  const accept={...preview,file:illustrated,action:'import',review:review.review};
  const count = () => prisma.asset.count({where:{uploadedById:gmId}});
  const beforePictures=await count();
  let temporary='';
  const writePicture=roomArtwork.importRoomArtwork;
  const fail=jest.spyOn(roomArtwork,'importRoomArtwork').mockImplementationOnce(async (...args)=>{
    await writePicture(...args); temporary=args[4][0]; throw new Error('Interrupted picture import');
  });
  try { await gm.post(destination).send(accept).expect(500); } finally { fail.mockRestore(); }
  expect(await count()).toBe(beforePictures);
  await expect(fs.access(temporary)).rejects.toMatchObject({code:'ENOENT'});
  await gm.post(destination).send(accept).expect(200);
  const copied=await prisma.mapLocation.findFirstOrThrow({where:{mapId:third.id,number:91}});
  const pictureId=(copied.details as {artworkId:string}).artworkId;
  expect(pictureId).not.toBe(roomPicture.id);
  const saved=await prisma.asset.findUniqueOrThrow({where:{id:pictureId}});
  expect(saved.scope).toBe('USER');
  expect(await fs.readFile(saved.filePath)).toEqual(picture);
  await player.get('/api/assets/maps/'+pictureId).expect(404);
  const afterArt=(await gm.post(destination).send({...preview,file:illustrated}).expect(200)).body;
  expect(afterArt.problem).toBeNull();
  expect(afterArt.resources.filter((x:{kind:string})=>x.kind==='Artwork')).toHaveLength(2);
  expect(afterArt.resources.every((x:{status:string})=>x.status==='installed')).toBe(true);
  const back=(await gm.post(destination).send({...cmd,selected:[copied.id],includeArtwork:true,includeEncounters:true}).expect(200)).body.file;
  const home=(await gm.post(src).send({...preview,selected:undefined,file:back}).expect(200)).body;
  expect(home.resources.every((x:{status:string})=>x.status==='installed')).toBe(true);
  await prisma.asset.update({where:{id:pictureId},data:{name:'Local picture label'}});
  const renamed = (await gm.post(destination).send({...preview,file:illustrated}).expect(200)).body;
  const label = renamed.resources.find((r:{kind:string;comparison?:string})=>r.kind==='Artwork' && r.comparison);
  expect(label.allowIncoming).toBe(false);
  const keep = [{comparison:label.comparison,use:'local'}];
  await gm.post(destination).send({...preview,file:illustrated,choices:[{...keep[0],use:'incoming'}]}).expect(409);
  const checked = (await gm.post(destination).send({...preview,file:illustrated,choices:keep}).expect(200)).body;
  expect(checked.problem).toBeNull();
  await gm.post(destination).send({...accept,choices:keep,review:checked.review}).expect(200);
  expect((await prisma.asset.findUniqueOrThrow({where:{id:pictureId}})).name).toBe('Local picture label');
  for (const asset of await prisma.asset.findMany({where:{uploadedById:gmId,originalName:{startsWith:'Copper fixture'}}})) {
    await prisma.asset.delete({where:{id:asset.id}});await fs.rm(asset.filePath,{force:true});
  }

});


it('creates independent playable maps over one base image and rolls back an interrupted scene', async () => {
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const art=(await gm.post('/api/assets/upload').field('type','MAP').field('scope','USER').attach('file',bytes,'Grid.png').expect(201)).body.asset;
  const door={id:randomUUID(),x1:0,y1:0,x2:50,y2:0,type:'door-closed'};
  const master=await prisma.map.create({data:{campaignId,name:'Copper workshop',width:12,height:8,gridSize:50,feetPerSquare:5,
    imageUrl:'/api/assets/maps/'+art.id,baseLayerUrl:'/api/assets/maps/'+art.id,wallSegments:[door],wallsBlockMovement:true,
    doorReachFeet:10,tokens:[],annotations:[],fogEnabled:false}});
  const marker=await prisma.mapLocation.create({data:{mapId:master.id,number:1,x:50,y:50,title:'Gate',
    details:{status:'completed',description:'',readAloud:'',notes:'Only the GM sees this.',hazards:'',traps:'',secrets:'',encounters:'',
      treasure:'',artworkId:null,document:null,relatedIds:[]}}});
  const src=privatePath.replace(mapId,master.id)+'/collection';
  const dst=privatePath.replace(mapId,preparedId)+'/collection';
  const {file}=(await gm.post(src).send({action:'export',selected:[marker.id],key:'gate',metadata:{title:'Gate',author:'Workshop',attribution:'Original',version:1},
    includeTreasure:false,includeScene:true}).expect(200)).body;
  expect(file.formatVersion).toBe(7);
  const cmd={action:'preview',file,includeTreasure:false,selected:[marker.id],instance:{name:'Friday',key:'friday'}};
  const plan=(await gm.post(dst).send(cmd).expect(200)).body;
  expect(plan.resources.map((r:{kind:string})=>r.kind).sort()).toEqual(['Artwork','Room','Scene']);
  const write={...cmd,action:'import',review:plan.review};
  const before=await prisma.map.count({where:{campaignId}});
  const beforeArt=await prisma.asset.count({where:{uploadedById:gmId}});
  const create=roomScenes.createRoomScene;
  const interrupted=jest.spyOn(roomScenes,'createRoomScene').mockImplementationOnce(async (...args)=>{
    await create(...args);throw new Error('Simulated interrupted map creation');
  });
  try {await gm.post(dst).send(write).expect(500);} finally {interrupted.mockRestore();}
  expect(await prisma.map.count({where:{campaignId}})).toBe(before);
  expect(await prisma.asset.count({where:{uploadedById:gmId}})).toBe(beforeArt);
  const first=(await gm.post(dst).send(write).expect(200)).body.sceneId;
  const again=(await gm.post(dst).send(cmd).expect(200)).body;
  expect(again.problem).toBeNull();expect(again.resources.every((r:{status:string})=>r.status==='installed')).toBe(true);
  await gm.post(dst).send(write).expect(409);
  const secondCmd={...cmd,instance:{key:'saturday',name:'Saturday'}};
  const saturday=(await gm.post(dst).send(secondCmd).expect(200)).body;
  expect(saturday.resources).toContainEqual({kind:'Artwork',title:art.name,status:'installed',dependency:true});
  const second=(await gm.post(dst).send({...secondCmd,action:'import',review:saturday.review}).expect(200)).body.sceneId;
  expect(first).not.toBe(second);
  const fetchMap=(id:string)=>prisma.map.findUniqueOrThrow({where:{id}});
  const friday=await fetchMap(first), other=await fetchMap(second);
  expect(friday).toMatchObject({wallSegments:[door],tokens:[],fogEnabled:true,doorReachFeet:10,wallsBlockMovement:true});
  expect(friday.imageUrl).toBe(other.imageUrl);expect(friday.imageUrl).not.toBe(master.imageUrl);
  await prisma.map.update({where:{id:first},data:{wallSegments:[{...door,type:'door-open'}]}});
  expect((await gm.post(dst).send(cmd).expect(200)).body.problem).toBeTruthy();
  expect((await fetchMap(second)).wallSegments).toEqual([door]);expect((await fetchMap(master.id)).wallSegments).toEqual([door]);
  expect((await prisma.campaign.findUniqueOrThrow({where:{id:campaignId}})).currentMapId).toBe(mapId);
  for(const asset of await prisma.asset.findMany({where:{uploadedById:gmId,originalName:{startsWith:'Grid'}}})){
    await prisma.asset.delete({where:{id:asset.id}});await fs.rm(asset.filePath,{force:true});
  }
});

it('rechecks reviewed art for the current seat, pairing, map and image edition', async () => {
  const title = 'Copper impression', text = 'A stamped leaf.';
  const sharp = (await import('sharp')).default;
  const png = (color: string) => sharp({ create: { width: 8, height: 6, channels: 3, background: color } }).png().toBuffer();
  const image = (await gm.post('/api/assets/upload').field('type','MAP').field('scope','USER')
    .attach('file',await png('blue'),'Workshop impression.png').expect(201)).body.asset;
  const asset = await prisma.asset.findUniqueOrThrow({ where: { id: image.id } });
  const id = randomUUID();
  const seat = await prisma.campaignMembership.findUniqueOrThrow({where:{userId_campaignId:{userId:playerId,campaignId}}});
  const details = { description:'Private', notes:'Private note', hazards:'', traps:'', secrets:'Concealed hatch', encounters:'',
    treasure:'', status:'prepared', document:null, relatedIds:[], readAloud:text, artworkId:asset.id };
  const base = '/api/campaigns/'+campaignId+'/tabletop';
  const { key } = (await gm.post(base+'/pair').expect(200)).body;
  const display = (suffix='') => request(app).get(base+'/view'+suffix).set('Authorization','Bearer '+key);
  const choose = (revision: number) => gm.post(privatePath).send({ action:'review-share', id, revision, picture:true });
  try {
    await gm.post(privatePath).send({action:'save',id,revision:null,room:{number:92,x:20,y:50,title:'Private hatch',details}}).expect(200);
    const review = (await choose(0).expect(200)).body;
    expect(review.picture.preview).toMatch(/^data:image\/webp;base64,/);
    const share = (revision: number, audience: string[] | 'campaign', displayKey: string | null, digest: string) =>
      gm.post(privatePath).send({action:'share',id,revision,discovery:{title,text},review:{audience,display:displayKey,picture:digest}});
    await share(0,[seat.id],null,review.picture.digest).expect(200);
    const list = async () => (await player.get(publicPath).expect(200)).body.discoveries;
    const entry = (await list()).find((r: {title:string})=>r.title===title);
    expect(entry).toEqual({id:entry.picture,picture:entry.picture,title,text});
    const url=publicPath+'?picture='+entry.picture;
    await player.get(url).expect(200).expect('Content-Type',/image\/webp/);
    expect((await display().expect(200)).body.discoveries).toBeUndefined();
    await display('?map='+mapId+'&picture='+entry.picture).expect(404);
    expect(JSON.stringify(entry)).not.toContain(asset.id);
    await prisma.campaign.update({where:{id:campaignId},data:{currentMapId:preparedId}});
    await player.get(url).expect(404);
    await prisma.campaign.update({where:{id:campaignId},data:{currentMapId:mapId}});
    await prisma.campaignMembership.delete({where:{id:seat.id}});
    await prisma.campaignMembership.create({data:{userId:playerId,campaignId,role:'PLAYER'}});
    await player.get(url).expect(404);
    await share(1,[seat.id],null,review.picture.digest).expect(409);
    await fs.writeFile(asset.filePath,await png('red'));
    await share(1,'campaign',review.display,review.picture.digest).expect(409);
    const next=(await choose(1).expect(200)).body;
    await share(1,'campaign',next.display,next.picture.digest).expect(200);
    const updated=(await list()).find((r: {title:string})=>r.title===title);
    expect(updated.picture).not.toBe(entry.picture);
    await player.get(url).expect(404);
    await display('?map='+mapId+'&picture='+updated.picture).expect(200).expect('Content-Type',/image\/webp/);
    await fs.writeFile(asset.filePath,await png('green'));
    await player.get(publicPath+'?picture='+updated.picture).expect(404);
    await gm.post(privatePath).send({action:'retract',id,revision:2}).expect(200);
    await player.get(publicPath+'?picture='+updated.picture).expect(404);
    expect((await list()).some((r: {title:string})=>r.title===title)).toBe(false);
  } finally {
    await prisma.mapLocation.deleteMany({where:{id}});
    await prisma.asset.delete({where:{id:asset.id}});
    await fs.rm(asset.filePath,{force:true});
  }
}, 20000);

it('keeps named illumination drafts on the GM map and requires the reviewed revision for edits', async () => {
  const endpoint = privatePath.replace('keyed-locations','illumination-plan');
  const region = { id:randomUUID(), name:'Private cellar plan', light:'darkness',
    points:[{x:0,y:0},{x:5,y:0},{x:5,y:5},{x:0,y:5}] };
  await gm.get(endpoint).expect(200,{revision:0,regions:[]});
  await player.get(endpoint).expect(403);
  await player.put(endpoint).send({revision:0,regions:[region]}).expect(403);
  await gm.put(endpoint).send({revision:0,regions:[{...region,points:[region.points[0],region.points[2],region.points[1],region.points[3]]}]}).expect(400);
  await gm.put(endpoint).send({revision:0,regions:[{...region,points:[{x:9999,y:0},...region.points.slice(1)]}]}).expect(400);
  const draft = await gm.put(endpoint).send({revision:0,regions:[region]}).expect(200);
  expect(draft.body).toEqual({revision:1,regions:[region]});
  await gm.put(endpoint).send({revision:0,regions:[]}).expect(409);
  const preview = endpoint+'/party-view?revision=1';
  await player.get(preview).expect(403);
  await gm.get(endpoint+'/party-view?revision=0').expect(409);
  await prisma.map.update({where:{id:mapId},data:{lightingEnabled:true}});
  const rendered = await gm.get(preview).expect(200).expect('Content-Type',/image\/png/);
  expect(rendered.body.subarray(1,4).toString()).toBe('PNG');
  const map = (await player.get(privatePath.replace('/keyed-locations','')).expect(200)).body.map;
  expect(JSON.stringify(map)).not.toContain(region.name);
  expect(map).not.toHaveProperty('illuminationPlan');
  const pairBase = '/api/campaigns/'+campaignId+'/tabletop';
  const {key}=(await gm.post(pairBase+'/pair').expect(200)).body;
  const display=await request(app).get(pairBase+'/view').set('Authorization','Bearer '+key).expect(200);
  expect(JSON.stringify(display.body)).not.toContain(region.name);
  await gm.get(endpoint.replace(mapId,preparedId)).expect(200,{revision:0,regions:[]});
  await gm.put(endpoint).send({revision:1,regions:[]}).expect(200,{revision:2,regions:[]});
});
