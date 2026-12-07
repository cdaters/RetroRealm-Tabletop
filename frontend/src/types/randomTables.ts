export type TableEntry = { text: string; next?: string } & ({ from: number; to: number } | { weight: number });

export interface RandomTable {
  id: string;
  name: string;
  description?: string;
  kind: 'range' | 'weighted';
  dice?: string;
  entries: TableEntry[];
}

export interface RandomTableLibrary {
  revision: number;
  document: { version: 1; tables: RandomTable[] };
}

export interface RandomTableRoll {
  steps: { name: string; faces: number[]; total: number; text: string }[];
  pending: { name: string; count: number; sides: number } | null;
}

export interface TableCollectionMetadata {
  title: string;
  version: number;
  author: string;
  attribution: string;
}
export interface TableCollectionFile {
  format: 'retrorealm-content-collection';
  formatVersion: 1 | 2;
  origin?: { namespace: string; key: string };
  kind: 'random-tables';
  collectionId: string;
  metadata: TableCollectionMetadata;
  document: RandomTableLibrary['document'];
  sha256: string;
}
export interface TableCollectionPreview {
  revision: number;
  resources: { id: string; name: string; localId: string; dependency: boolean; status: 'new' | 'present' | 'conflict'; current?: RandomTable; incoming?: RandomTable; decision?: 'local' | 'incoming' }[];
  problem: string | null;
  combined: RandomTableLibrary['document'] | null;
}
