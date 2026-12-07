export interface AmbientVoice {
  slot: number;
  revision: string;
  assetId?: string | null;
  startedAt: number | null;
  positionMs: number;
  volume: number;
  loop: boolean;
  fadeMs: number;
  mediaUrl: string | null;
}
export type AmbientAction =
  | { action: 'play'; assetId: string }
  | { action: 'pause' | 'resume' | 'stop' | 'remove' }
  | { action: 'settings'; volume?: number; loop?: boolean; fadeMs?: number };

export interface AmbientSnapshot {
  master: number;
  masterRevision: string | null;
  serverTime: number;
  voices: AmbientVoice[];
}

export interface MusicTimeline {
  revision?: string;
  startedAt?: number | null;
  positionMs?: number;
  paused?: boolean;
}

export interface MusicTrack extends MusicTimeline {
  assetId: string;
  audioUrl: string;
  volume: number;
  loop: boolean;
}

export interface SoundCheck {
  mapId: string;
  playerId: string | null;
  column: number;
  row: number;
  radiusFeet: number;
  spirit: boolean;
  dampenWalls: boolean;
  zonePoints?: { x: number; y: number }[] | null;
}

export type EmitterDefinition = Omit<SoundCheck, 'mapId' | 'playerId'> & {
  sourceKey: string;
  name: string;
  assetId: string;
  volume: number;
  loop: boolean;
  windowSeconds: number;
};
export type PreparedEmitter = Omit<EmitterDefinition, 'assetId'> & { assetId: string | null; revision: string; enabled: boolean; running: boolean };
export type EmitterEdit =
  | { action: 'save'; definition: EmitterDefinition; revision: string | null; enabled: boolean }
  | { action: 'remove'; sourceKey: string; revision: string };
export type HeardVoice = Pick<AmbientVoice, 'loop' | 'startedAt' | 'volume' | 'fadeMs' | 'positionMs'> & { mediaUrl: string; endsAt: number | null };
