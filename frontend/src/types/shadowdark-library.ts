export interface PackSummary {
  id: string;
  name: string;
  attribution: string;
  version: number;
  schemaVersion: number;
  categories: string[];
  count: number;
  dependencies: { packId: string; minimumVersion: number; optional?: boolean }[];
}
export interface InstalledPack extends PackSummary {
  personal: boolean;
  shareable: boolean;
  campaigns: number;
  available: number;
}
export interface LibraryListing {
  revision: string;
  managed: boolean;
  packs: InstalledPack[];
}
export interface CampaignSources {
  revision: string;
  managed: boolean;
  packs: { id: string; name: string; version: number; available: number; creatureCount: number; enabled: boolean }[];
}
