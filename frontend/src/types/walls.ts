/**
 * Wall and Fog of War Types — Frontend
 *
 * IMPORTANT: Keep this file in sync with backend/src/types/walls.ts.
 * These types define the data structures for the wall segment and fog of war
 * systems. Any changes here must be mirrored in the backend type file.
 */

// ── Wall Segments ─────────────────────────────────────────────────────────────

export type WallType = 'wall' | 'door-closed' | 'door-open' | 'door-locked' | 'door-secret' | 'window';

export interface WallSegment {
  id: string;   // UUID, assigned on creation
  x1: number;   // map-space pixels, origin top-left
  y1: number;
  x2: number;
  y2: number;
  type: WallType;
}

/** A wall a batch add did not add: its place in the request, and why (the single add's message). */
export interface SkippedWall {
  index: number;
  reason: string;
}

/** What a batch add of walls answers: the walls added, those skipped, and how many the map now holds. */
export interface WallsAdded {
  added: WallSegment[];
  skipped: SkippedWall[];
  total: number;
}

// ── Fog of War ────────────────────────────────────────────────────────────────

/**
 * Fog state: a flat array of booleans, one per fog cell.
 * Cell (col, row) maps to index: row * fogCols + col.
 * true = revealed to players, false = hidden.
 */
export interface FogState {
  fogCols: number;     // number of fog cells horizontally
  fogRows: number;     // number of fog cells vertically
  cellPx: number;      // fog cell size in map pixels (default 32)
  revealed: boolean[]; // length = fogCols * fogRows
}

export type FogOperation =
  | { op: 'reveal'; cells: number[] }   // cell indices to reveal
  | { op: 'hide'; cells: number[] }     // cell indices to hide
  | { op: 'reveal_all' }
  | { op: 'hide_all' };

// ── Light Sources ────────────────────────────────────────────────────────────

export interface LightSource {
  id: string;          // UUID, assigned on creation
  x: number;           // map-space pixels, origin top-left
  y: number;
  brightRadius: number; // bright-light radius in grid squares (full visibility, strong glow)
  dimRadius: number;    // dim-light radius in grid squares (lightly obscured, faint glow; >= brightRadius)
  color: string;        // hex color e.g. '#ffcc66' (warm amber default)
  enabled: boolean;     // toggle without deleting (extinguished torch)
}

/** Managed source configuration and its local fuel budget when unlit. */
export interface LightManagement {
  inventoryItem?: true;
  name: string;
  tokenId: string | null;
  plane: 'token' | 'spirit';
  revision: number;
  fuel?: {
    durationMs: number;
    remainingMs: number;
    durationRounds?: number;
    remainingRounds?: number;
    reusable: boolean;
    clockId: string | null;
  };
}

/** A map light as seen by the GM. Clock data is sampled, never stored on the map. */
export interface ManagedLight extends LightSource {
  management: LightManagement;
  clock?: LightClockSnapshot;
}

export interface LightClockSnapshot {
  id: string;
  deadline: number | null;
  remainingMs: number;
  remainingRounds?: number;
  roundPaused?: boolean;
  revision: number;
  shared: boolean;
  serverTime: number;
}

type LightCommandTarget = { lightId: string; revision: number; clockRevision?: number };
type LightFuelSetup = { durationMs: number; reusable: boolean };

export type LightManagementCommand =
  | { action: 'create'; light: LightSource; name: string; tokenId: string; fuel?: LightFuelSetup }
  | { action: 'adopt'; lightId: string; name: string; tokenId: string | null; fuel?: LightFuelSetup }
  | (LightCommandTarget & (
      | { action: 'edit'; name: string; light: LightSource }
      | { action: 'attach'; tokenId: string }
      | { action: 'emit'; enabled: boolean }
      | { action: 'ignite'; mode: 'independent' | 'shared' | 'fresh' }
      | { action: 'drop' | 'pause' | 'resume' | 'douse' | 'replace' | 'refuel' | 'remove' }
    ));
