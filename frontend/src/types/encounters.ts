export type GridPoint = { x: number; y: number };
export interface EncounterMember {
  kind: 'creature' | 'template';
  sourceId: string;
  name: string;
  quantity: string;
  offset: GridPoint;
  hidden: boolean;
}
export interface EncounterRecipe {
  name: string;
  description: string;
  members: EncounterMember[];
}
export interface EncounterGroup extends EncounterRecipe {
  id: string;
  campaignId: string;
  revision: number;
}
export interface EncounterPreview {
  digest: string;
  faces: number[][];
  tokens: { name: string; position: GridPoint; visible: boolean; size: { width: number; height: number } }[];
}
