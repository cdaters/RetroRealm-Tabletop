import { z } from 'zod';
import { MAX_MAP_EMITTERS, soundEmitterDefinition } from './soundEmitter';

const volume = z.number().min(0).max(1);
const selected = z.strictObject({ assetId:z.uuid(), volume, loop:z.boolean(), playing:z.boolean() });
export const maxMapSoundscapes = 12;
export const atmosphereEffect = z.enum(['rain','mist','leaves','sparkles','snow','wind']).nullable();
export const preparedMix = z.strictObject({
  music:selected.nullable(), master:volume, effect:atmosphereEffect,
  layers:z.array(selected.extend({slot:z.int().min(1).max(4),fadeMs:z.int().min(0).max(5000)})).max(4)
    .refine(rows=>new Set(rows.map(r=>r.slot)).size===rows.length),
  sources:z.array(soundEmitterDefinition.extend({ enabled:z.boolean(), playing:z.boolean() })).max(MAX_MAP_EMITTERS)
    .refine(rows=>new Set(rows.map(r=>r.sourceKey)).size===rows.length),
});
export const preparedSoundscape = z.strictObject({ sceneKey:z.uuid(), name:z.string().trim().min(1).max(80), mix:preparedMix });
export type PreparedMix = z.infer<typeof preparedMix>;

export function mixRecordings(mix: PreparedMix) {
  return [...new Set([...(mix.music ? [mix.music.assetId] : []), ...mix.layers.map(l=>l.assetId), ...mix.sources.map(s=>s.assetId)])];
}

export function remapMix(mix: PreparedMix, remap: (id: string) => string): PreparedMix {
  const recording = <T extends { assetId: string }>(row: T) => ({ ...row, assetId:remap(row.assetId) });
  return { ...mix, music:mix.music && recording(mix.music), layers:mix.layers.map(recording), sources:mix.sources.map(recording) };
}
