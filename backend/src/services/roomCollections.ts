import { collectionChoices, reviewCollectionChanges, type ResourceReview } from './roomCollectionChanges';
import { sceneFields, sceneDefinition, instanceChoice, createRoomScene, exportRoomScene, sceneMatches } from './roomCollectionScenes';
import { artworkRecord, exportRoomArtwork, reviewRoomArtwork, importRoomArtwork, type PictureRefs } from './roomCollectionArtwork';
import { encounterPackage, encounterDependencies, exportEncounters, reviewEncounters } from './roomCollectionEncounters';
import { promises as fs } from 'node:fs';
import { CollectionError, portableDocument, exportRoomDocuments, reviewRoomDocument, importRoomDocument } from './roomCollectionDocuments';
import { z } from 'zod';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/rbac';
import { keyedRoom } from '../validators/mapLocations';
import { parcelContents } from './treasureParcels';
import { collectionMetadata, digest } from './collectionFormat';
import { withMapsLocked } from '../utils/mapTokens';
import { toJson } from '../utils/prisma-json';

const ids = z.array(z.uuid()).min(1).max(40);
const key = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);
const room = keyedRoom.pick({ number: true, title: true, x: true, y: true }).extend({
  id: z.uuid(), artworkId: z.uuid().optional(), encounterId: z.uuid().optional(), document: keyedRoom.shape.details.shape.document.unwrap().optional(), details: keyedRoom.shape.details.omit({ status: true, artworkId: true, document: true }),
});
const parcel = z.strictObject({ id: z.uuid(), locationId: z.uuid(), encounterId: z.uuid().optional(), name: z.string().trim().min(1).max(160), contents: parcelContents });
const resourceKind = z.enum(['room', 'parcel', 'document', 'encounter', 'creature', 'template', 'artwork']);
type ResourceKind = z.infer<typeof resourceKind>;
const namespace = z.string().regex(/^[a-f0-9]{32}$/);
const originRef = z.strictObject({ kind: resourceKind, localId: z.uuid(), namespace, sourceId: z.uuid() });
const payload = z.strictObject({
  format: z.literal('retrorealm-content-collection'), formatVersion: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)]), kind: z.literal('keyed-rooms'),
  scene: sceneDefinition.optional(), pictures: z.array(artworkRecord).min(1).max(64).optional(), encounters: encounterPackage.optional(), origin: namespace, origins: z.array(originRef).max(484).optional(), key, metadata: collectionMetadata,
  gameSystem: z.string().max(80).nullable(), rooms: z.array(room).min(1).max(40), parcels: z.array(parcel).max(100), documents: z.array(portableDocument).max(40).optional(),
});
const file = payload.extend({ sha256: z.string().regex(/^[a-f0-9]{64}$/) });
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('export'), selected: ids, includeTreasure: z.boolean(), includeDocuments: z.boolean().optional(), includeEncounters: z.boolean().optional(), includeArtwork: z.boolean().optional(), includeScene: z.boolean().optional(), key, metadata: collectionMetadata }),
  z.strictObject({ action: z.literal('preview'), instance:instanceChoice.optional(), choices: collectionChoices.optional(), file, selected: ids.optional(), includeTreasure: z.boolean() }),
  z.strictObject({ action: z.literal('import'), instance:instanceChoice.optional(), choices: collectionChoices.optional(), file, selected: ids, includeTreasure: z.boolean(), review: z.string().length(64) }),
]);
type LinkedRoom = { id: string; details: { relatedIds: string[] } };
function linked<T extends LinkedRoom>(rooms: T[], selected: string[]): T[] {
  const byId = new Map(rooms.map(r => [r.id, r]));
  if (byId.size !== rooms.length) throw new CollectionError('Room IDs must be unique.');
  const chosen = new Set<string>();
  function visit(id: string) {
    if (chosen.has(id)) return;
    const row = byId.get(id);
    if (!row) throw new CollectionError('A linked room is missing from the selection or file.');
    chosen.add(id);
    if (chosen.size > 40) throw new CollectionError('A package can include up to 40 linked rooms.');
    row.details.relatedIds.forEach(visit);
  }
  selected.forEach(visit);
  return rooms.filter(row => chosen.has(row.id));
}
// Deterministic UUIDv8 scoped to a destination map. Repeated imports recognize
// the same resource. Another playable map receives a separate copy.
function destinationId(mapId: string, origin: string, type: string, source: string) {
  const hex = digest([mapId, origin, type, source].join('/'));
  return [hex.slice(0, 8), hex.slice(8, 12), '8' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-');
}
function checkPortable(contents: z.infer<typeof parcelContents>) {
  if (contents.items.some(item => item.source || item.magicSource))
    throw new CollectionError('This parcel needs an installed content pack. Exclude treasure or choose another room.');
}

function pictureRefs(rooms: {artworkId?: string}[], sources: {creatures: {artworkId?: string}[]; templates: {artworkId?: string}[]} | undefined) {
  const refs: PictureRefs = new Map();
  for (const room of rooms) if (room.artworkId) refs.set(room.artworkId,'MAP');
  for (const member of [...(sources?.creatures ?? []), ...(sources?.templates ?? [])]) {
    if (!member.artworkId) continue;
    if (refs.has(member.artworkId) && refs.get(member.artworkId) !== 'TOKEN') throw new CollectionError('A picture cannot be both room and token artwork.');
    refs.set(member.artworkId,'TOKEN');
  }
  return refs;
}

export async function roomCollection(req: AuthenticatedRequest, res: Response) {
  const input = command.safeParse(req.body);
  if (!input.success) return res.status(400).json({ message: 'Check the room selection, package metadata and file format.' });
  const cmd = input.data;
  const { campaignId, id: anchorId } = req.params;
  const instance = cmd.action === 'export' ? undefined : cmd.instance;
  const layout = cmd.action === 'export' ? undefined : cmd.file.scene;
  if (instance && !layout) return res.status(400).json({message:'Choose a package with a prepared scene.'});
  const mapId = instance && layout ? destinationId(campaignId,layout.namespace,'scene-'+layout.id,instance.key) : anchorId;
  const userId = req.session.userId!;
  const createdFiles: string[] = [];
  const admin = req.session.platformRole === 'ADMIN';
  try {
    const result = await withMapsLocked([anchorId,mapId], async tx => {
      const anchor = await tx.map.findFirst({ where: { id: anchorId, campaignId,
        campaign: { memberships: { some: { userId, role: 'GM' } } } },
        select: { ...sceneFields, campaign: { select: { gameSystem: true } } } });
      if (!anchor) throw new CollectionError('Map unavailable.', 404);
      const placedScene = instance ? await tx.map.findFirst({where:{id:mapId,campaignId},select:sceneFields}) : null;
      const map = instance && layout ? {...anchor,width:layout.width,height:layout.height,gridSize:layout.gridSize} : anchor;
      const own = digest('retrorealm-keyed-rooms/' + mapId).slice(0, 32);
      if (cmd.action === 'export') {
        const rows = await tx.mapLocation.findMany({ where: { mapId }, orderBy: { number: 'asc' } });
        const selected = linked(rows.map(row => ({ ...row, details: keyedRoom.shape.details.parse(row.details) })), cmd.selected);
        const rooms = selected.map(row => {
          if ((row.details.artworkId && !cmd.includeArtwork) || (row.encounterGroupId && !cmd.includeEncounters))
            throw new CollectionError('This room needs encounter or artwork dependencies outside this package.');
          if (row.details.document && !cmd.includeDocuments)
            throw new CollectionError('Include linked documents to export this room and its heading reference.');
          return room.parse({ id: row.id, ...(row.details.artworkId && { artworkId: row.details.artworkId }), ...(row.encounterGroupId && { encounterId: row.encounterGroupId }), ...(row.details.document && { document: row.details.document }), number: row.number, title: row.title, x: row.x / map.gridSize, y: row.y / map.gridSize,
            details: keyedRoom.shape.details.omit({ status: true, artworkId: true, document: true }).strip().parse(row.details) });
        });
        const parcels = cmd.includeTreasure ? await tx.treasureParcel.findMany({ where: { campaignId, locationId: { in: rooms.map(r => r.id) } },
          orderBy: { id: 'asc' }, take: 101, select: { id: true, locationId: true, name: true, contents: true, encounterId: true } }) : [];
        const documents = await exportRoomDocuments(tx, rooms.flatMap(r => r.document ? [r.document.id] : []), userId, admin);
        const encounterIds = new Set([...rooms, ...parcels].flatMap(row => row.encounterId ? [row.encounterId] : []));
        if (encounterIds.size && !cmd.includeEncounters) throw new CollectionError('Include the linked encounters to export these rooms and parcels.');
        const encounters = await exportEncounters(tx, campaignId, encounterIds);
        const scene = cmd.includeScene ? await exportRoomScene(tx,anchor,own) : undefined;
        const refs = pictureRefs(rooms,encounters);
        if (refs.size && !cmd.includeArtwork) throw new CollectionError('Include linked artwork to carry these room and token pictures.');
        if (scene) {
          if (refs.get(scene.artworkId) === 'TOKEN') throw new CollectionError('The scene base must be a map picture.');
          refs.set(scene.artworkId,'MAP');
        }
        const pictures = await exportRoomArtwork(tx,refs,userId,admin);
        const origins = await tx.mapCollectionOrigin.findMany({ where: { mapId, OR: [
          { kind: 'artwork', localId: { in: pictures.map(row => row.id) } },
          { kind: 'encounter', localId: { in: encounters?.groups.map(row => row.id) ?? [] } },
          { kind: 'creature', localId: { in: encounters?.creatures.map(row => row.id) ?? [] } },
          { kind: 'template', localId: { in: encounters?.templates.map(row => row.id) ?? [] } },
          { kind: 'room', localId: { in: rooms.map(row => row.id) } },
          { kind: 'parcel', localId: { in: parcels.map(row => row.id) } },
          { kind: 'document', localId: { in: documents.map(row => row.id) } },
        ] }, select: { kind: true, localId: true, namespace: true, sourceId: true }, orderBy: [{ kind: 'asc' }, { localId: 'asc' }] });
        const body = payload.parse({ format: 'retrorealm-content-collection', formatVersion: scene ? 7 : pictures.length ? 6 : encounters ? 5 : origins.length ? 4 : documents.length ? 3 : 2,
          ...(scene && { scene }), ...(pictures.length > 0 && { pictures }), ...(encounters && { encounters }), ...(origins.length > 0 && { origins }),
          ...(documents.length > 0 && { documents }), kind: 'keyed-rooms', origin: own,
          key: cmd.key, metadata: cmd.metadata, gameSystem: map.campaign.gameSystem, rooms, parcels: parcels.map(({ encounterId, ...row }) => {
            const item = parcel.parse({ ...row, ...(encounterId && { encounterId }) }); checkPortable(item.contents); return item;
          }) });
        const out = { ...body, sha256: digest(JSON.stringify(body)) };
        if (Buffer.byteLength(JSON.stringify(out)) > 256000) throw new CollectionError('Select fewer rooms to fit the 256 KB file limit.');
        return { file: out };
      }

      const { sha256, ...body } = cmd.file;
      if (Buffer.byteLength(JSON.stringify(cmd.file)) > 256000 || digest(JSON.stringify(body)) !== sha256)
        throw new CollectionError('The room file is too large or its checksum does not match.');
      if (body.gameSystem !== map.campaign.gameSystem) throw new CollectionError('Choose a destination using the same game system.');
      const allRooms = new Set(body.rooms.map(r => r.id));
      if (new Set(body.rooms.map(r => r.number)).size !== body.rooms.length ||
        body.rooms.some(r => r.details.relatedIds.some(id => id === r.id || !allRooms.has(id))) ||
        new Set(body.parcels.map(row => row.id)).size !== body.parcels.length || body.parcels.some(row => !allRooms.has(row.locationId)))
        throw new CollectionError('The room numbers, links or parcel identities are inconsistent.');
      body.parcels.forEach(row => checkPortable(row.contents));
      const docs = body.documents ?? [];
      const docIds = new Set(docs.map(d => d.id));
      const required = new Set(body.rooms.flatMap(r => r.document ? [r.document.id] : []));
      if ((body.formatVersion === 2 && (body.documents || required.size)) || docs.length !== docIds.size ||
          docIds.size !== required.size || [...required].some(id => !docIds.has(id)))
        throw new CollectionError('The document dependencies do not match the selected rooms.');
      const encounterIdsFor = (rows: {encounterId?: string}[]) => new Set(rows.flatMap(row => row.encounterId ? [row.encounterId] : []));
      const allEncounters = encounterDependencies(body.encounters, encounterIdsFor([...body.rooms, ...body.parcels]));
      if ((body.formatVersion < 6 && (body.formatVersion === 5) !== !!body.encounters) || (body.encounters &&
        (allEncounters.groups.length !== body.encounters.groups.length || allEncounters.creatures.length !== body.encounters.creatures.length ||
         allEncounters.templates.length !== body.encounters.templates.length))) throw new CollectionError('Check the encounter dependencies in the file.');
      const pictures = body.pictures ?? [];
      const refs = pictureRefs(body.rooms,allEncounters);
      if ((body.formatVersion === 7) !== !!body.scene) throw new CollectionError('Check the prepared scene definition.');
      if (body.scene) {
        if (refs.get(body.scene.artworkId) === 'TOKEN') throw new CollectionError('The scene base must be a map picture.');
        refs.set(body.scene.artworkId,'MAP');
      }
      if ((body.formatVersion >= 6) !== !!pictures.length || refs.size !== pictures.length ||
        new Set(pictures.map(p => p.id)).size !== pictures.length || pictures.some(p => refs.get(p.id) !== p.type))
        throw new CollectionError('The included artwork does not match the room or encounter resources.');
      const picks = cmd.selected ?? body.rooms.map(r => r.id);
      const rooms = linked(body.rooms, picks);
      const selectedIds = new Set(rooms.map(r => r.id));
      const parcels = body.parcels.filter(p => cmd.includeTreasure && selectedIds.has(p.locationId));
      const originEntries = body.origins ?? [];
      const lineage = new Map(originEntries.map(ref => [ref.kind + '/' + ref.localId, ref]));
      const identities = new Set<string>();
      if ((body.formatVersion < 5 && (body.formatVersion === 4) !== !!originEntries.length) || lineage.size !== originEntries.length)
        throw new CollectionError('Check the resource identities in this collection.');
      function reference(kind: ResourceKind, localId: string) {
        return lineage.get(kind + '/' + localId) ?? { kind, localId, namespace: body.origin, sourceId: localId };
      }
      const resourcesByKind = { room: body.rooms, parcel: body.parcels, document: docs, encounter: allEncounters.groups, creature: allEncounters.creatures, template: allEncounters.templates, artwork: pictures };
      for (const ref of originEntries) {
        if (!resourcesByKind[ref.kind].some(row => row.id === ref.localId))
          throw new CollectionError('The file names an origin for an absent resource.');
      }
      for (const kind of resourceKind.options) {
        for (const row of resourcesByKind[kind]) {
          const ref = reference(kind, row.id);
          const identity = [kind, ref.namespace, ref.sourceId].join('/');
          if (identities.has(identity)) throw new CollectionError('The same source resource appears twice.');
          identities.add(identity);
        }
      }
      // Instances of the same prepared scene can use one local base picture.
      // Retain that mapping on subsequent room-only imports to the same map.
      const recordedPictures = pictures.length ? await tx.mapCollectionOrigin.findMany({where:{mapId,kind:'artwork'},
        select:{localId:true,namespace:true,sourceId:true}}) : [];
      const pictureIds = new Map(recordedPictures.map(row => [row.namespace+'/'+row.sourceId,row.localId]));
      const local = (kind: ResourceKind, id: string) => {
        const ref = reference(kind, id);
        if (kind === 'artwork') {
          const installed = pictureIds.get(ref.namespace+'/'+ref.sourceId);
          if (installed) return installed;
          if (instance && layout?.artworkId===id) return destinationId(campaignId,ref.namespace,'scene-artwork',ref.sourceId);
        }
        return own === ref.namespace ? ref.sourceId : destinationId(mapId, ref.namespace, kind, ref.sourceId);
      };
      const rows = await tx.mapLocation.findMany({ where: { mapId } });
      const installedParcels = await tx.treasureParcel.findMany({ where: { campaignId, id: { in: parcels.map(p => local('parcel', p.id)) } } });
      const resources: ResourceReview[] = [];
      const comparisons = reviewCollectionChanges(sha256, mapId, cmd.choices ?? []);
      const linkedEncounters = encounterDependencies(body.encounters, encounterIdsFor([...rooms, ...parcels]));
      const selectedPictures = pictureRefs(rooms,linkedEncounters);
      if (instance && layout) {
        selectedPictures.set(layout.artworkId,'MAP');
        const identity = placedScene && await tx.mapCollectionOrigin.findUnique({where:{mapId_kind_localId:{mapId,kind:'scene',localId:mapId}}});
        const matches = placedScene && identity?.namespace===layout.namespace && identity.sourceId===layout.id &&
          sceneMatches(placedScene,layout,instance.name,local('artwork',layout.artworkId));
        resources.push({kind:'Scene',title:instance.name,status:placedScene ? matches ? 'installed' : 'conflict' : 'new'});
      }
      const usedPictures = pictures.filter(p => selectedPictures.has(p.id));
      const newPictures = [];
      for (const picture of usedPictures) {
        const id = local('artwork',picture.id);
        const { status, installedName } = await reviewRoomArtwork(tx,id,picture,userId,admin);
        const resource: ResourceReview = { kind:'Artwork', title:picture.name, status, dependency:true };
        if (installedName !== undefined) {
          comparisons.compare(resource, id, 0, { name: installedName }, { name: picture.name }, false);
        }
        resources.push(resource);
        if (status === 'new') newPictures.push({id,picture});
      }
      const encounterPlan = await reviewEncounters(tx, campaignId, map.campaign.gameSystem, userId, linkedEncounters, local, comparisons);
      resources.push(...encounterPlan.resources);
      const selectedDocs = new Set(rooms.flatMap(r => r.document ? [r.document.id] : []));
      const newDocuments = [];
      for (const doc of docs.filter(d => selectedDocs.has(d.id))) {
        const id = local('document', doc.id);
        const status = await reviewRoomDocument(tx, id, doc, userId, admin);
        resources.push({ kind: 'Document', title: doc.name, status, dependency: true });
        if (status === 'new') newDocuments.push({ id, doc });
      }
      const newRooms = [];
      const roomUpdates = [];
      for (const entry of rooms) {
        const id = local('room', entry.id);
        const existing = rows.find(row => row.id === id);
        const details = { ...entry.details, relatedIds: entry.details.relatedIds.map(ref => local('room', ref)), document: entry.document ? { ...entry.document, id: local('document', entry.document.id) } : null, artworkId: entry.artworkId ? local('artwork',entry.artworkId) : null, status: 'prepared' };
        const data = { id, mapId, encounterGroupId: entry.encounterId ? local('encounter', entry.encounterId) : null, title: entry.title, number: entry.number, x: entry.x * map.gridSize, y: entry.y * map.gridSize, details: toJson(details) };
        const existingDetails = existing && keyedRoom.shape.details.parse(existing.details);
        const fields = { title: data.title, number: data.number, x: data.x, y: data.y,
          encounterGroupId: data.encounterGroupId, ...keyedRoom.shape.details.parse(details) };
        const current = existing && existingDetails && { title: existing.title, number: existing.number,
          x: existing.x, y: existing.y, encounterGroupId: existing.encounterGroupId, ...existingDetails, status: 'prepared' };
        const matches = current && JSON.stringify(current) === JSON.stringify(fields);
        const fits = !rows.some(r => r.id !== id && r.number === entry.number) && entry.x < map.width && entry.y < map.height;
        const status = existing ? matches ? 'installed' : 'conflict' : fits ? 'new' : 'conflict';
        const resource: ResourceReview = { kind: 'Room', title: entry.title, status, dependency: !picks.includes(entry.id) };
        resources.push(resource);
        if (status === 'new') newRooms.push(data);
        if (status === 'conflict' && current && existing && existingDetails &&
            comparisons.compare(resource, id, existing.revision, current, fields, fits) === 'incoming') {
          roomUpdates.push({ ...data, revision: existing.revision, details: toJson({ ...details, status: existingDetails.status }) });
        }
      }
      const newParcels = [];
      const parcelUpdates = [];
      for (const item of parcels) {
        const id = local('parcel', item.id), locationId = local('room', item.locationId);
        const existing = installedParcels.find(row => row.id === id);
        const encounterId = item.encounterId ? local('encounter', item.encounterId) : null;
        const fields = { name: item.name, locationId, encounterId, contents: item.contents };
        const current = existing && { name: existing.name, locationId: existing.locationId, encounterId: existing.encounterId,
          contents: parcelContents.parse(existing.contents) };
        const matches = current && JSON.stringify(current) === JSON.stringify(fields);
        const resource: ResourceReview = { kind: 'Treasure', title: item.name, status: existing ? matches ? 'installed' : 'conflict' : 'new' };
        resources.push(resource);
        const data = { ...fields, contents: toJson(item.contents) };
        if (!existing) newParcels.push({ id, campaignId, ...data });
        else if (!matches && current && comparisons.compare(resource, id, existing.revision, current, fields) === 'incoming') {
          parcelUpdates.push({ id, revision: existing.revision, data });
        }
      }
      comparisons.finish();
      const problem = rows.length + newRooms.length > 200 ? 'This map would exceed 200 locations.'
        : resources.some(r => r.status === 'conflict' && !r.use) ? 'A room number, map boundary or local edit conflicts with this selection.' : null;
      const selectedResources = { room: rooms, parcel: parcels, document: docs.filter(doc => selectedDocs.has(doc.id)), encounter: linkedEncounters.groups, creature: linkedEncounters.creatures, template: linkedEncounters.templates, artwork: usedPictures };
      const origins = resourceKind.options.flatMap(kind => selectedResources[kind].flatMap(row => {
        const ref = reference(kind, row.id);
        return ref.namespace === own ? [] : [{ mapId, kind, localId: local(kind, row.id), namespace: ref.namespace, sourceId: ref.sourceId }];
      }));
      const recorded = origins.length ? await tx.mapCollectionOrigin.findMany({
        where: { mapId, OR: origins.map(({ kind, localId }) => ({ kind, localId })) },
        select: { kind: true, localId: true },
      }) : [];
      const saved = new Set(recorded.map(entry => entry.kind + '/' + entry.localId));
      const missingOrigins = origins.filter(entry => !saved.has(entry.kind + '/' + entry.localId));
      const recordOrigins = missingOrigins.length;
      const review = digest(JSON.stringify([mapId, sha256, picks, cmd.includeTreasure, resources, problem, recordOrigins, instance]));
      let addedEncounters = 0;
      if (cmd.action === 'import') {
        if (problem || cmd.review !== review) throw new CollectionError(problem ?? 'The destination changed. Review the selection again.', 409);
        for (const {id,picture} of newPictures) await importRoomArtwork(tx,id,picture,userId,createdFiles);
        if (instance && layout && !placedScene)
          await createRoomScene(tx,campaignId,mapId,instance.name,layout,local('artwork',layout.artworkId));
        addedEncounters = await encounterPlan.save();
        for (const { id, doc } of newDocuments) await importRoomDocument(tx, id, doc, userId, createdFiles);
        for (const { id, mapId: destinationMap, revision, ...data } of roomUpdates) {
          const updated = await tx.mapLocation.updateMany({ where: { id, mapId: destinationMap, revision },
            data: { ...data, revision: { increment: 1 } } });
          if (!updated.count) throw new CollectionError('A room changed. Review its update again.', 409);
        }
        if (newRooms.length) await tx.mapLocation.createMany({ data: newRooms });
        for (const { id, revision, data } of parcelUpdates) {
          const updated = await tx.treasureParcel.updateMany({ where: { id, campaignId, revision },
            data: { ...data, revision: { increment: 1 } } });
          if (!updated.count) throw new CollectionError('A parcel changed. Review its update again.', 409);
        }
        if (newParcels.length) await tx.treasureParcel.createMany({ data: newParcels });
        if (recordOrigins) await tx.mapCollectionOrigin.createMany({ data: missingOrigins });
      }
      return { resources, review, problem, recordOrigins, updated: roomUpdates.length + parcelUpdates.length + encounterPlan.updated, ...(cmd.action === 'import' && instance && {sceneId:mapId}), added: cmd.action === 'import' ? newRooms.length + newParcels.length + newDocuments.length + addedEncounters + newPictures.length + (instance && !placedScene ? 1 : 0) : 0 };
    });
    createdFiles.length = 0; // The transaction now owns these files.
    return res.set('Cache-Control', 'private, no-store').json(result);
  } catch (error) {
    await Promise.all(createdFiles.map(file => fs.rm(file, { force: true })));
    if (error instanceof CollectionError) return res.status(error.status).json({ message: error.message });
    if (error instanceof z.ZodError) return res.status(400).json({ message: 'The package exceeds a resource limit or contains an unsupported definition.' });
    throw error;
  }
}
