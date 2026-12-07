import type { HeardVoice } from './ambientVoice';

export interface SoundCue {
  cueKey: string;
  assetId: string | null;
  name: string;
  category: string;
  tags: string[];
  favorite: boolean;
  volume: number;
  windowSeconds: number;
  playing: boolean;
  revision: string;
}
export type CueDefinition = Omit<SoundCue, 'assetId' | 'revision' | 'playing'> & { assetId: string };
export type CueCommand =
  | { action: 'save'; definition: CueDefinition; revision: string | null }
  | { action: 'play' | 'stop' | 'remove'; cueKey: string; revision: string };
export interface SoundboardSnapshot {
  cues?: SoundCue[];
  voice: HeardVoice | null;
  serverTime: number;
}
