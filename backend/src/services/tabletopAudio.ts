import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { readJsonObject } from '../utils/prisma-json';
import { readMaster } from './ambientMaster';
import { availableAudio } from './campaignAudioAccess';
import { hearingAtMap } from './emitterHearing';

function digest(value:string) { return createHash('sha256').update(value).digest('hex'); }
function sign(key:string, value:string) { return createHmac('sha256',key).update(value).digest('hex'); }
function matches(expected:string, actual:string) {
  return /^[a-f0-9]{64}$/.test(actual) && timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(actual,'hex'));
}

type Voice = { mediaUrl:string; volume:number; loop:boolean; startedAt:number; positionMs:number; fadeMs:number; endsAt:number|null };
type Asset = { id:string; filePath:string };
type Access = {pair:string} | {cookie:string; media:string};

/** Every range resolves the live party mix again, including the pair, current map and current GM's asset eligibility. */
export function tabletopAudio(campaignId:string, access:Access) {
  return prisma.$transaction(async tx => {
    const pair = await tx.tabletopDisplay.findUnique({where:{campaignId}, select:{keyHash:true,
      campaign:{select:{updatedAt:true,currentMapId:true,spiritLayerEnabled:true,vibeSettings:true,musicEndsAt:true}}}});
    if (!pair) return null;
    const cookie = sign(pair.keyHash,'tabletop-audio-cookie');
    if ('pair' in access ? !matches(pair.keyHash,digest(access.pair)) : !matches(cookie,access.cookie)) return null;
    const now = new Date();
    const campaign = pair.campaign;
    const settings = readJsonObject(campaign.vibeSettings);
    const master = readMaster(campaign.vibeSettings).volume;
    const tracks: {key:string; asset:Asset; voice:Voice}[] = [];
    function add(identity:string, asset:Asset, voice:Omit<Voice,'mediaUrl'>) {
      const key = sign(pair!.keyHash,'media/'+identity);
      tracks.push({key,asset,voice:{...voice,mediaUrl:'/api/campaigns/'+campaignId+'/tabletop/audio/media/'+key}});
    }
    const music = readJsonObject(settings?.atmosphereAudio as Prisma.JsonValue);
    if (typeof music?.assetId==='string' && !music.paused && (!campaign.musicEndsAt || campaign.musicEndsAt>now)) {
      const asset = await tx.asset.findFirst({where:{...availableAudio(campaignId),id:music.assetId},select:{id:true,filePath:true}});
      if (asset) {
        const start = typeof music.startedAt==='number' ? music.startedAt : campaign.updatedAt.getTime();
        add('music/'+asset.id+'/'+start,asset,{volume:typeof music.volume==='number'?Math.min(1,Math.max(0,music.volume)):0.5,
          loop:music.loop!==false,startedAt:start,positionMs:typeof music.positionMs==='number'?music.positionMs:0,fadeMs:250,
          endsAt:campaign.musicEndsAt?.getTime()??null});
      }
    }
    const asset = {select:{id:true,filePath:true}};
    const layers = await tx.campaignAmbientVoice.findMany({where:{campaignId,startedAt:{not:null},asset:availableAudio(campaignId),
      OR:[{endsAt:null},{endsAt:{gt:now}}]},include:{asset},orderBy:{slot:'asc'}});
    for (const row of layers) if (row.startedAt) add('layer/'+row.grant,row.asset,{volume:row.volume,loop:row.loop,
      startedAt:row.startedAt.getTime(),positionMs:row.positionMs,fadeMs:row.fadeMs,endsAt:row.endsAt?.getTime()??null});
    if (campaign.currentMapId) {
      const heard = await hearingAtMap(tx,campaignId,campaign.currentMapId,campaign.spiritLayerEnabled);
      for (const source of heard) add('map/'+source.grant,source.asset,source.voice);
    }
    const cue = await tx.campaignSoundCue.findFirst({where:{campaignId,endsAt:{gt:now},startedAt:{not:null},asset:availableAudio(campaignId)},include:{asset}});
    if (cue?.startedAt && cue.endsAt && cue.grant) add('cue/'+cue.grant,cue.asset,{volume:cue.volume,loop:false,startedAt:cue.startedAt.getTime(),
      positionMs:0,fadeMs:0,endsAt:cue.endsAt.getTime()});
    return {cookie,master,serverTime:now.getTime(),
      voices:tracks.map(row=>row.voice),asset:'media' in access ? tracks.find(row=>matches(row.key,access.media))?.asset : undefined};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
