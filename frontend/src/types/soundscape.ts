import type { EmitterDefinition } from './ambientVoice';

interface Selection { assetId:string; volume:number; loop:boolean; playing:boolean }
export interface PreparedMix {
  music:Selection | null;
  layers:(Selection & {slot:number;fadeMs:number})[];
  sources:(EmitterDefinition & {enabled:boolean;playing:boolean})[];
  master:number;
  effect:string|null;
}
export interface SavedSoundscape { sceneKey:string;name:string;revision:string;mix:PreparedMix|null }
export type SceneCommand =
  | {action:'capture';name:string;sceneKey:string;revision:string|null}
  | {action:'apply'|'remove';sceneKey:string;revision:string};
