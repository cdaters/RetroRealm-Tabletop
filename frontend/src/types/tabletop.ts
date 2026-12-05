export interface TabletopCamera {
  mapId: string;
  x: number;
  y: number;
  zoom: number;
  follow: boolean;
}
export interface TabletopFrame {
  serverTime: number;
  camera: TabletopCamera | null;
  scene: {
    id: string;
    name: string;
    width: number;
    height: number;
    terrain: { key: string; data?: string; memory: string | null };
    tokens: Array<{
      id: string;
      name: string;
      position: { x: number; y: number };
      size: { width: number; height: number };
      party: boolean;
      hp?: number;
      conditions: string[];
    }>;
    timers: Array<{ id: string; name: string; deadline: number | null; remainingMs: number }>;
    initiative: Array<{ id: string; active: boolean }>;
  } | null;
}
