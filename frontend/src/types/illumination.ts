export interface IlluminationRegion {
  id: string;
  name: string;
  light: 'daylight' | 'darkness';
  points: { x: number; y: number }[];
}
export interface IlluminationPlan {
  revision: number;
  includePersonalViews?: boolean;
  presentationVersion?: number;
  appliedRevision?: number | null;
  regions: IlluminationRegion[];
}
