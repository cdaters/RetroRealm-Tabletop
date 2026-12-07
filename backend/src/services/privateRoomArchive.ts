import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { keyedRoom, discoveryDraft, portableDiscovery } from '../validators/mapLocations';
import { shadowdarkInventoryItemSchema } from '../validators/game-systems/shadowdark.schema';
import { archivedMagicItem, magicSnapshot } from './partyArchive';
import { parcelDraft } from './treasureParcels';
import { ArchiveRefusedError } from '../utils/archive';
import { toJson } from '../utils/prisma-json';
import { portableDocument, exportRoomDocuments, importRoomDocument } from './roomCollectionDocuments';
import { artworkRecord, exportRoomArtwork, reviewRoomArtwork, importRoomArtwork } from './roomCollectionArtwork';
import type { PartyMap } from './partyRecovery';

const revision = z.int().min(0).max(2147483646);
const room = keyedRoom.omit({ encounterGroupId: true }).extend({ id: z.uuid(), mapIndex: z.int().nonnegative(),
  encounterIndex: z.int().nonnegative().nullable(), revision, discovery: discoveryDraft.nullable() });
const parcel = parcelDraft.omit({ encounterId: true }).extend({ encounterIndex: z.int().nonnegative().nullable(), revision });
export const privateRooms = z.strictObject({ version: z.literal(1), rooms: z.array(room).max(10000),
  parcels: z.array(parcel).max(10000), documents: z.array(portableDocument).max(2000), artwork: z.array(artworkRecord).max(2000),
  dropped: z.array(z.strictObject({ locationId: z.uuid().nullable(), item: shadowdarkInventoryItemSchema, magic: archivedMagicItem })
    .refine(v => v.item.itemId === v.magic.itemId && v.item.quantity === 1)).max(10000) });
function refuse(message: string): never { throw new ArchiveRefusedError(message); }
function reference<K,V>(index: Map<K,V>, key: K): V {
  return index.get(key) ?? refuse('A private room, parcel or file needs a missing dependency.');
}
function identities(ids: string[]) {
  const result = new Map(ids.map(id => [id, randomUUID()]));
  if (result.size !== ids.length) refuse('The private room archive repeats a physical or resource identity.');
  return result;
}
export async function exportPrivateRooms(tx: Prisma.TransactionClient, campaignId: string, maps: {id:string}[],
  groups: string[], viewer: { userId: string; isAdmin: boolean }) {
  const mapIndex = new Map(maps.map((m,i) => [m.id,i]));
  const groupIndex = new Map(groups.map((id,i) => [id,i]));
  const rooms = await tx.mapLocation.findMany({ where: { map: { campaignId } }, orderBy: [{ mapId: 'asc' }, { number: 'asc' }], take:10001 });
  const parcels = await tx.treasureParcel.findMany({ where: { campaignId }, orderBy: { id: 'asc' }, take:10001 });
  const drops = await tx.awardedMagicItem.findMany({ where: { campaignId, characterId:null }, orderBy:{itemId:'asc'}, take:10001 });
  const roomIds = identities(rooms.map(r => r.id));
  const data = rooms.map(r => keyedRoom.shape.details.parse(r.details));
  const docs = await exportRoomDocuments(tx,data.flatMap(d => d.document ? [d.document.id] : []),viewer.userId,viewer.isAdmin);
  const pictureIds = new Set(data.flatMap(d => d.artworkId ? [d.artworkId] : []));
  const pics = await tx.asset.findMany({where:{id:{in:[...pictureIds]}},select:{id:true,type:true}});
  const pictures = await exportRoomArtwork(tx,new Map(pics.map(p => [p.id, p.type === 'TOKEN' ? 'TOKEN' : 'MAP'])),viewer.userId,viewer.isAdmin);
  const assets = identities([...docs,...pictures].map(a => a.id));
  return privateRooms.parse({version:1, documents:docs.map(d=>({...d,id:reference(assets,d.id)})),
    artwork:pictures.map(p=>({...p,id:reference(assets,p.id)})),
    rooms:rooms.map((r,i) => {
      const details=data[i];
      return { id:reference(roomIds,r.id),mapIndex:reference(mapIndex,r.mapId),encounterIndex:r.encounterGroupId && reference(groupIndex,r.encounterGroupId),
        revision:r.revision,number:r.number,title:r.title,x:r.x,y:r.y,discovery:portableDiscovery(r.published ?? r.recoveredDiscovery),
        details:{...details, relatedIds:details.relatedIds.map(id=>reference(roomIds,id)), artworkId:details.artworkId && reference(assets,details.artworkId),
          document:details.document && {...details.document,id:reference(assets,details.document.id)} } };
    }),
    parcels:parcels.map(p=>({name:p.name,contents:p.contents,revision:p.revision, locationId:p.locationId && reference(roomIds,p.locationId),
      encounterIndex:p.encounterId && reference(groupIndex,p.encounterId)})),
    dropped:drops.map(d=>{
      const item=shadowdarkInventoryItemSchema.parse(d.droppedInventory);
      if(item.itemId !== d.itemId) refuse('A dropped magical item has lost its physical inventory record.');
      const itemId=randomUUID();
      return {locationId:d.locationId && reference(roomIds,d.locationId),item:{...item,itemId},magic:magicSnapshot(d,itemId)};
    }) });
}

export async function restorePrivateRooms(tx: Prisma.TransactionClient, file: z.infer<typeof privateRooms>, campaignId: string,
  maps: Map<number,PartyMap>, groups: string[], gm: string, createdFiles: string[], createdAssets: string[]) {
  const ids = identities(file.rooms.map(r=>r.id));
  const docs = identities(file.documents.map(d=>d.id)), pictures = identities(file.artwork.map(p=>p.id));
  const items = identities(file.dropped.map(d=>d.magic.itemId));
  const counts = new Map<number,number>(), roomMap = new Map(file.rooms.map(r=>[r.id,r.mapIndex]));
  const encounter = (index:number|null) => index === null ? null : groups[index] ?? refuse('A room or parcel needs a missing encounter.');
  const usedDocs = new Set(file.rooms.flatMap(r=>r.details.document ? [r.details.document.id] : []));
  const usedPics = new Set(file.rooms.flatMap(r=>r.details.artworkId ? [r.details.artworkId] : []));
  for (const d of file.documents) {
    if (!usedDocs.has(d.id)) refuse('The archive contains an unlinked private document.');
    const id=reference(docs,d.id); createdAssets.push(id);
    await importRoomDocument(tx,id,d,gm,createdFiles);
  }
  for (const p of file.artwork) {
    if (!usedPics.has(p.id)) refuse('The archive contains unlinked private artwork.');
    const id=reference(pictures,p.id); createdAssets.push(id);
    await reviewRoomArtwork(tx,id,p,gm,false);
    await importRoomArtwork(tx,id,p,gm,createdFiles);
  }
  for(const r of file.rooms) {
    const map=reference(maps,r.mapIndex),d=r.details;
    counts.set(r.mapIndex,(counts.get(r.mapIndex)??0)+1);
    if(counts.get(r.mapIndex)!>200 || r.x>=map.width*map.gridSize || r.y>=map.height*map.gridSize ||
      new Set(d.relatedIds).size!==d.relatedIds.length || d.relatedIds.some(id=>id===r.id || roomMap.get(id)!==r.mapIndex))
      refuse('A keyed room exceeds its map bounds or has invalid related locations.');
    await tx.mapLocation.create({data:{id:reference(ids,r.id),mapId:map.id,title:r.title,number:r.number,x:r.x,y:r.y,revision:r.revision,
      encounterGroupId:encounter(r.encounterIndex),...(r.discovery && {recoveredDiscovery:toJson(r.discovery)}),
      details:toJson({...d,relatedIds:d.relatedIds.map(id=>reference(ids,id)),artworkId:d.artworkId && reference(pictures,d.artworkId),
        document:d.document && {...d.document,id:reference(docs,d.document.id)}})}});
  }
  if(file.parcels.length) await tx.treasureParcel.createMany({data:file.parcels.map(p=>({campaignId,name:p.name,contents:toJson(p.contents),
    revision:p.revision,locationId:p.locationId && reference(ids,p.locationId),encounterId:encounter(p.encounterIndex)}))});
  if(file.dropped.length) await tx.awardedMagicItem.createMany({data:file.dropped.map(d=>{
    const {policy,provenance,...magic}=d.magic,itemId=reference(items,magic.itemId);
    return {...magic,...policy,itemId,campaignId, locationId:d.locationId && reference(ids,d.locationId),droppedInventory:toJson({...d.item,itemId}),
      ...(provenance && {provenance:toJson(provenance)})};
  })});
}
