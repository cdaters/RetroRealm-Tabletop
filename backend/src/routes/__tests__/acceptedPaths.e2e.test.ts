import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { pathSamples } from '../../services/pathExploration';
import { toJson } from '../../utils/prisma-json';

const app = createTestApp();
const gm = request.agent(app), west = request.agent(app), east = request.agent(app);
let campaign: string, map: string, owner: string, walker: string, watcher: string;
const token = randomUUID(), eastToken = randomUUID(), hidden = randomUUID();
const route = () => '/api/campaigns/' + campaign + '/maps/' + map;
const personal = () => '/api/campaigns/' + campaign + '/personal-sight';
const character = (id: string, x: number, controlledBy?: string) => ({
  id, name: 'Piece', type: controlledBy ? 'player' : 'npc', controlledBy, layer: 'token', visible: true,
  position: { x, y: 2 }, size: { width: 1, height: 1 }, rotation: 0, imageUrl: '', conditions: [], metadata: {},
});
beforeAll(async () => {
  const users: string[] = [];
  for (const seat of [gm,west,east]) {
    const member = await createTestUser();
    await seat.post('/api/auth/login').send({email: member.email, password:TEST_PASSWORD}).expect(200);
    users.push(member.id);
  }
  [owner,walker,watcher] = users;
  campaign = (await createTestCampaign(owner)).id;
  await prisma.campaignMembership.createMany({data:users.map((userId,i)=>({campaignId:campaign,userId,role:i?'PLAYER':'GM'}))});
  map=(await prisma.map.create({data:{campaignId:campaign,name:'Night path',width:20,height:6,gridSize:32,imageUrl:'',baseLayerUrl:'',
    annotations:[], lightingEnabled:true,globalIllumination:false,fogEnabled:false,
    tokens:toJson([character(token,1,walker),character(eastToken,18,watcher),character(hidden,5)])}})).id;
  await prisma.campaign.update({where:{id:campaign},data:{currentMapId:map,status:'ACTIVE'}});
});
afterAll(async()=>{await cleanupCampaigns([campaign]);await cleanupUsers([owner,walker,watcher])});
const view = async (session: typeof west) => (await session.get(route()).expect(200)).body.map;
async function png(session: typeof west, address: string) {
  const result = await session.get(address).expect(200);
  return sharp(result.body).ensureAlpha().raw().toBuffer({resolveWithObject:true});
}
it('samples a dogleg on its legs and bounds long movement work',()=>{
 const samples=pathSamples([{x:1,y:1},{x:1,y:9},{x:14,y:9}],16);
 expect(samples).toHaveLength(16);expect(samples.every(p=>p.x===1||p.y===9)).toBe(true);
 expect(samples.at(-1)).toEqual({x:14,y:9});
});
it('remembers only observed pixels for the moving player and public party, independently of live pieces',async()=>{
 expect((await view(west)).explorePaths).toBe(false);
 await gm.put(route()).send({explorePaths:true}).expect(200);
 const start=await view(west);
 await east.put(route()+'/tokens/'+token).send({position:{x:11,y:2},commandRevision:start.commandRevision}).expect(403);
 expect(await prisma.pathExploration.count({where:{mapId:map}})).toBe(0);
 await west.put(route()+'/tokens/'+token).send({position:{x:11,y:2},commandRevision:start.commandRevision}).expect(200);
 const state=await view(west);
 expect(state.tokens.map((t:{id:string})=>t.id)).not.toContain(hidden);
 const image=await png(west,state.imageUrl), opposite=await png(east,(await view(east)).imageUrl);
 const point=(x:number,y:number)=>(y*image.info.width+x)*4;
 // No art uploaded in this fixture; the unlit surface is (87,82,74) before dim-light shading.
 const middle=point(5*32+16,112), below=point(5*32+16,141), dest=point(11*32+16,112);
 expect([...image.data.subarray(middle,middle+4)]).toEqual([25,25,25,255]);
 expect(image.data[below+3]).toBe(0);
 expect(image.data[dest]).toBe(43);expect(opposite.data[middle+3]).toBe(0);
 const personalFrame=(await west.get(personal()).expect(200)).body.scene;
 const personalData=await sharp(Buffer.from(personalFrame.terrain.data,'base64')).ensureAlpha().raw().toBuffer();
 expect(personalData.equals(image.data)).toBe(true);
 const party=(await gm.get(route()+'/player-preview').query({kind:'party'}).expect(200)).body;
 const displayed=await sharp(Buffer.from(party.terrain.data,'base64')).ensureAlpha().raw().toBuffer();
 expect(displayed[middle]).toBe(25);expect(party.tokens.map((t:{id:string})=>t.id)).not.toContain(hidden);
 const rows=await prisma.pathExploration.findMany({where:{mapId:map}});
 expect(rows.map(r=>r.audience).sort()).toEqual(['party','player:'+walker]);
 const versions=(await prisma.map.findUniqueOrThrow({where:{id:map}})).explorationVersions;
 await west.put(route()+'/tokens/'+token).send({position:{x:1,y:2},commandRevision:state.commandRevision}).expect(200);
 expect((await prisma.map.findUniqueOrThrow({where:{id:map}})).explorationVersions).toEqual(versions);
 await gm.put(route()).send({explorationEnabled:false}).expect(200);
 expect(await prisma.pathExploration.count({where:{mapId:map}})).toBe(0);
 expect((await png(west,(await view(west)).imageUrl)).data[middle+3]).toBe(0);
});
