import { randomUUID } from 'node:crypto';
import { playbackDeadline } from '../utils/audioDuration';
import { stat } from 'node:fs/promises';
import { Prisma, type Asset } from '@prisma/client';
import { readJsonObject } from '../utils/prisma-json';
import { storedFilePath } from '../utils/storedPath';
import { mixRecordings, preparedMix, type PreparedMix } from '../validators/soundscapes';
import { emitterRunning } from './emitterHearing';
import { maySelect } from './campaignAudioAccess';
import { soundFitsMap } from './positionalSound';

type Tx = Prisma.TransactionClient;
export async function captureMix(tx:Tx, campaignId:string, mapId:string, settings:Prisma.JsonValue, musicEndsAt:Date|null) {
  const vibe = readJsonObject(settings);
  const primary = readJsonObject(vibe?.atmosphereAudio as Prisma.JsonValue);
  const master = readJsonObject(vibe?.atmosphereMaster as Prisma.JsonValue);
  const rows = await tx.campaignAmbientVoice.findMany({ where:{campaignId}, orderBy:{slot:'asc'} });
  const emitters = await tx.mapSoundEmitter.findMany({ where:{mapId},orderBy:{sourceKey:'asc'} });
  const now = Date.now();
  return preparedMix.safeParse({
    music:primary?.assetId ? { assetId:primary.assetId, volume:primary.volume ?? 0.5, loop:primary.loop!==false, playing:!primary.paused && (!musicEndsAt || musicEndsAt.getTime()>now) } : null,
    master:master?.volume ?? 1, effect:vibe?.atmosphereEffect ?? null,
    layers:rows.map(({slot,assetId,volume,loop,fadeMs,startedAt,endsAt})=>({slot,assetId,volume,loop,fadeMs,playing:!!startedAt && (!endsAt || endsAt.getTime()>now)})),
    sources:emitters.map(({mapId:_map,grant:_grant,revision:_revision,startedAt,...source})=>({
      ...source,playing:source.enabled && emitterRunning({...source,startedAt},now),
    })),
  });
}

export async function usableMix(tx:Tx, mix:PreparedMix, campaignId:string, actor:string, width:number, height:number) {
  if (mix.sources.some(s=>!soundFitsMap(s,width,height))) return false;
  const ids=mixRecordings(mix);
  if (!ids.length) return true;
  const rows=await tx.$queryRaw<Asset[]>`SELECT * FROM "Asset" WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR SHARE`;
  if (rows.length!==ids.length || rows.some(a=>!maySelect(a,campaignId,actor))) return false;
  const files=await Promise.all(rows.map(a=>stat(storedFilePath(a.filePath)).catch(()=>null)));
  return files.every(f=>f?.isFile());
}

/** Applying deliberately restarts the reviewed mix. The row locks also protect the live controls. */
export async function applyMix(tx:Tx, campaignId:string, mapId:string, mix:PreparedMix, settings:Prisma.JsonValue) {
  const now = new Date();
  const timed = [mix.music, ...mix.layers].filter(voice => voice?.playing && !voice.loop);
  const paths = await tx.asset.findMany({where:{id:{in:timed.flatMap(voice => voice ? [voice.assetId] : [])}},select:{id:true,filePath:true}});
  const byId = new Map(paths.map(row => [row.id,row.filePath]));
  function deadline(id:string) {
    const path = byId.get(id);
    return path ? playbackDeadline(path,false,now,0) : null;
  }
  const music = mix.music ? { assetId:mix.music.assetId, volume:mix.music.volume, loop:mix.music.loop,
    paused:!mix.music.playing, startedAt:mix.music.playing ? now.getTime() : null, positionMs:0, revision:randomUUID() } : null;
  const vibe = { ...readJsonObject(settings), atmosphereAudio:music, atmosphereEffect:mix.effect, atmosphereMaster:{volume:mix.master,revision:randomUUID()} };
  await tx.campaign.update({where:{id:campaignId},data:{musicEndsAt:music && !music.loop && !music.paused ? await deadline(music.assetId) : null,vibeSettings:vibe as Prisma.InputJsonObject}});
  await tx.campaignAmbientVoice.deleteMany({where:{campaignId}});
  for (const { playing,...layer } of mix.layers) {
    await tx.campaignAmbientVoice.create({data:{...layer,campaignId,endsAt:playing && !layer.loop ? await deadline(layer.assetId) : null,startedAt:playing ? now : null,positionMs:0,grant:randomUUID(),revision:randomUUID()}});
  }
  await tx.mapSoundEmitter.deleteMany({where:{mapId}});
  for (const { playing,zonePoints,...source } of mix.sources) {
    await tx.mapSoundEmitter.create({data:{...source,mapId,zonePoints:zonePoints ?? Prisma.DbNull,
      startedAt:source.enabled && playing ? now : null,grant:randomUUID(),revision:randomUUID()}});
  }
  return { music, effect:mix.effect };
}
