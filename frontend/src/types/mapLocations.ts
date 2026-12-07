export interface LocationDetails {
  description: string;
  readAloud: string;
  notes: string;
  hazards: string;
  traps: string;
  secrets: string;
  encounters: string;
  treasure: string;
  status: 'prepared' | 'visited' | 'completed';
  document: { id: string; heading: string } | null;
  artworkId: string | null;
  relatedIds: string[];
}

export interface MapLocationDraft {
  encounterGroupId?: string | null;
  number: number;
  title: string;
  x: number;
  y: number;
  details: LocationDetails;
}

export interface LocationDiscovery { title: string; text: string }
export interface RoomShareReview {
  members: { id: string; role: string; user: { displayName: string } }[];
  display: string | null;
  picture: { digest: string; preview: string } | null;
}
export interface RoomShareAudience {
  audience: 'campaign' | string[];
  display: string | null;
  picture: string | null;
}
export interface MapLocation extends MapLocationDraft {
  id: string;
  revision: number;
  recoveredDiscovery?: LocationDiscovery | null;
  published: (LocationDiscovery & { audience?: RoomShareAudience['audience']; artwork?: unknown; display?: string | null }) | null;
}

export type MapLocationCommand = { action: 'save'; id: string; revision: number | null; room: MapLocationDraft }
  | { action: 'retract' | 'delete'; id: string; revision: number }
  | { action: 'share'; id: string; revision: number; discovery: LocationDiscovery; review?: RoomShareAudience };

export interface RoomCollectionFile {
  format: 'retrorealm-content-collection'; formatVersion: 2 | 3 | 4 | 5 | 6 | 7; origins?: { kind: 'room' | 'parcel' | 'document' | 'encounter' | 'template' | 'creature' | 'artwork'; localId: string; namespace: string; sourceId: string }[]; kind: 'keyed-rooms'; key: string; origin: string;
  metadata: import('./randomTables').TableCollectionMetadata; sha256: string; gameSystem: string | null;
  rooms: { id: string; title: string; number: number }[];
  scene?: {name:string; width:number; height:number; gridSize:number; artworkId:string};
  pictures?: { id: string; type: 'MAP' | 'TOKEN'; name: string; format: 'png' | 'jpeg' | 'gif' | 'webp'; bytes: string }[];
  encounters?: { groups: { id: string; name: string }[] };
  documents?: { id: string; name: string }[];
  parcels: { id: string; name: string; locationId: string }[];
}
export interface RoomCollectionChoice {
  comparison: string;
  use: 'local' | 'incoming';
}
export interface RoomCollectionReview {
  updated?: number;
  sceneId?: string;
  recordOrigins?: number;
  review: string; problem: string | null; added: number;
  resources: { kind: 'Room' | 'Treasure' | 'Document' | 'Encounter' | 'NPC template' | 'Creature' | 'Artwork' | 'Scene'; title: string; status: 'new' | 'installed' | 'conflict'; dependency?: boolean;
    comparison?: string; use?: RoomCollectionChoice['use']; allowIncoming?: boolean;
    changes?: { field: string; local: unknown; incoming: unknown }[] }[];
}
