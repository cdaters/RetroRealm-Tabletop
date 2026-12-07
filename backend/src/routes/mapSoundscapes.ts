import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { Response } from 'express';
import { prisma } from '../config/database';
import type { AuthenticatedRequest } from '../middleware/rbac';
import logger from '../utils/logger';
import { maxMapSoundscapes, mixRecordings, preparedMix } from '../validators/soundscapes';
import { captureMix, usableMix, applyMix } from '../services/soundscapes';
import { broadcastToCampaign } from '../websocket/utils';

const key=z.strictObject({sceneKey:z.uuid(),revision:z.uuid()});
const edit=z.discriminatedUnion('action',[
  key.extend({action:z.literal('capture'),name:z.string().trim().min(1).max(80),revision:z.uuid().nullable()}),
  key.extend({action:z.enum(['apply','remove'])}),
]);

export async function getSoundscapes(req:AuthenticatedRequest,res:Response) {
  const {mapId,campaignId}=req.params;
  const map=await prisma.map.findFirst({where:{id:mapId,campaignId,campaign:{memberships:{some:{userId:req.session.userId!,role:'GM'}}}},
    select:{soundscapes:{select:{sceneKey:true,name:true,revision:true,mix:true},orderBy:{name:'asc'}}}});
  if (!map) return res.sendStatus(404);
  const scenes=map.soundscapes.map(scene=>({...scene,mix:preparedMix.parse(scene.mix)}));
  const ids=[...new Set(scenes.flatMap(s=>mixRecordings(s.mix)))];
  const assets=await prisma.asset.findMany({where:{id:{in:ids},type:'AUDIO',OR:[{scope:'GLOBAL'},{scope:'CAMPAIGN',campaignId},{scope:'USER',uploadedById:req.session.userId!}]},select:{id:true}});
  const allowed=new Set(assets.map(a=>a.id));
  return res.set('Cache-Control','private, no-store').json({soundscapes:scenes.map(s=>
    mixRecordings(s.mix).every(id=>allowed.has(id)) ? s : {...s,mix:null})});
}

export async function changeSoundscape(req:AuthenticatedRequest,res:Response) {
  const input=edit.safeParse(req.body);
  if (!input.success) return res.status(400).json({message:'Check the soundscape name and revision.'});
  const cmd=input.data,{campaignId,mapId}=req.params,actor=req.session.userId!;
  const result=await prisma.$transaction(async tx=>{
    const [campaign]=await tx.$queryRaw<{currentMapId:string|null;vibeSettings:Prisma.JsonValue;musicEndsAt:Date|null}[]>`SELECT "currentMapId","vibeSettings","musicEndsAt" FROM "Campaign" WHERE id=${campaignId} FOR UPDATE`;
    const [map]=await tx.$queryRaw<{width:number;height:number}[]>`SELECT width,height FROM "Map" WHERE id=${mapId} AND "campaignId"=${campaignId} FOR UPDATE`;
    const [seat]=await tx.$queryRaw<{role:string}[]>`SELECT role FROM "CampaignMembership" WHERE "campaignId"=${campaignId} AND "userId"=${actor} FOR SHARE`;
    if (seat?.role!=='GM') return {status:403} as const;
    if (!campaign || !map) return {status:404} as const;
    if (campaign.currentMapId!==mapId) return {status:409} as const;
    const where={mapId_sceneKey:{mapId,sceneKey:cmd.sceneKey}};
    const old=await tx.mapSoundscape.findUnique({where});
    if ((old?.revision ?? null)!==cmd.revision) return {status:409} as const;
    if (cmd.action==='remove') {await tx.mapSoundscape.delete({where});return {status:204} as const;}
    const result=cmd.action==='capture' ? await captureMix(tx,campaignId,mapId,campaign.vibeSettings,campaign.musicEndsAt) : preparedMix.safeParse(old?.mix);
    if (!result.success || !await usableMix(tx,result.data,campaignId,actor,map.width,map.height)) return {status:422} as const;
    if (cmd.action==='capture') {
      if (!old && await tx.mapSoundscape.count({where:{mapId}})>=maxMapSoundscapes) return {status:422} as const;
      const data={mix:result.data,name:cmd.name,revision:randomUUID()};
      await tx.mapSoundscape.upsert({where,create:{...data,mapId,sceneKey:cmd.sceneKey},update:data});
      return {status:204} as const;
    }
    const playing=await applyMix(tx,campaignId,mapId,result.data,campaign.vibeSettings);
    // Invalidate other clients' reviews so retries cannot restart the mix twice.
    await tx.mapSoundscape.update({where,data:{revision:randomUUID()}});
    return {status:204,playing} as const;
  });
  if (result.status!==204) {
    const messages={403:'Only the current GM can change a soundscape.',404:'Map unavailable.',409:'The active map or saved soundscape changed. Reopen it.',
      422:'Check the recordings and source positions. Each map holds up to twelve soundscapes.'};
    return res.status(result.status).json({message:messages[result.status]});
  }
  if (result.playing) {
    const {music,effect}=result.playing, stamp={setBy:actor,timestamp:new Date().toISOString()};
    try {
      broadcastToCampaign(campaignId,'atmosphere.audio.updated',{...music,assetId:music?.assetId ?? null,audioUrl:music ? '/api/assets/audio/'+music.assetId : null,...stamp});
      broadcastToCampaign(campaignId,'atmosphere.effect.updated',{effect,...stamp});
      broadcastToCampaign(campaignId,'atmosphere.layers.changed',{});
    } catch { logger.warn('Soundscape applied while realtime delivery was unavailable',{campaignId}); }
  }
  return res.sendStatus(204);
}
