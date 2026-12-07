import { preparedMix, mixRecordings } from '../validators/soundscapes';
import { exportPrivateRooms } from './privateRoomArchive';
import { CollectionError } from './roomCollectionDocuments';
import { ZodError } from 'zod';
import { exportParty, privateArchiveIdentities } from './partyArchive';
import { exportAwards, MAX_ARCHIVED_AWARDS } from './treasureAwardArchives';
import { encounterArchive } from './encounterArchives';
import { ArchiveRefusedError } from '../utils/archive';
import { exportDroppedLights } from './droppedLightArchives';
import { exportManagedLights } from './lightArchives';
import { loadLightClocks } from './lightClocks';
import { legacyLights } from '../utils/mapLights';
/**
 * Campaign Export Service
 * Builds a .cozyvtt ZIP archive containing all campaign data:
 * maps, tokens, creatures (custom only), token templates, and asset files.
 *
 * The archive is written to the response as it is made, never held whole:
 * a campaign's pictures can be hundreds of megabytes, in a backend that has
 * a few hundred for every table. Before anything is sent, the files it
 * would hold are added up and an archive over the import limit is refused,
 * since no server on the defaults could take it back.
 *
 * Security: strips all user IDs, server-specific paths, and internal references.
 */

import { Prisma } from '@prisma/client';
import type { Writable } from 'stream';
import path from 'path';
import fs from 'fs';
import { prisma } from '../config/database';
import logger from '../utils/logger';
import { writeZipTo, type ZipEntrySource } from '../utils/zipWriter';
import { storedFilePath } from '../utils/storedPath';
import { getCampaignArchiveSizeLimit, megabytes } from '../utils/campaignArchiveSize';
import { readTokens, readJsonObject } from '../utils/prisma-json';
import { extractAssetId } from '../utils/asset-urls';
import { vibePeriodAudioAssetId } from '../utils/vibeAudio';
import { maySelect } from './campaignAudioAccess';
import { canReadAsset } from './permissions';
import { IMPORT_LIMITS } from '../validators/campaignImport';
import { MAX_EXTENSION_LENGTH, MAX_ORIGINAL_NAME_LENGTH, shortenFileName } from '../validators/assets';
import { DRAWING_ORDER, campaignGmId, drawingForArchive } from './mapDrawings';

// ── Exported types ──────────────────────────────────────────────────────────

export interface ExportOptions {
  includePrivateRooms?: boolean;
  includeParty?: boolean;
  includeAudio?: boolean;
  includeTokens?: boolean;
  includeAwardHistory?: boolean;
  includeEncounters?: boolean;
  includeDroppedLights?: boolean;
}

/** Who is exporting: only assets they may read go into the archive. */
export interface ExportViewer {
  userId: string;
  isAdmin: boolean;
}

/** An export checked and ready to write. */
export interface PreparedExport {
  filename: string;
  /** Write the archive to `out`, resolving once all of it has been written. */
  writeTo(out: Writable): Promise<void>;
}

/** The export would make an archive larger than this server takes. */
/** What a data file of the archive holds, in words. */
function dataFileLabel(name: string): string {
  if (name.startsWith('maps/')) return 'map data';
  if (name.startsWith('creatures/')) return 'creatures';
  if (name.startsWith('token-templates/')) return 'token templates';
  if (name.startsWith('assets/')) return 'picture and sound list';
  return 'settings';
}

export class ExportTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportTooLargeError';
  }
}

/**
 * Bytes a ZIP spends on each entry besides its content: two headers and a
 * data descriptor, with the name in both headers. Generous for any name this
 * exporter writes.
 */
const ZIP_BYTES_PER_ENTRY = 256;

// ── Asset reference extractor ───────────────────────────────────────────────

/** What the Asset Library shows of an asset: its own name, description and tags. */
interface AssetDetails {
  name: string;
  description: string | null;
  tags: string[];
}

/**
 * An asset going into the archive: its file, and what the asset manifest says
 * of it. Only the campaign's own assets, and the exporter's own personal
 * ones, carry their details: a picture of another member's own library that
 * the campaign uses goes as its file alone, since an archive is shared off
 * the server, and what its uploader wrote about it is theirs.
 */
interface ArchivedAsset {
  filePath: string;
  mimeType: string;
  originalName: string;
  type: string;
  fileSize: number;
  details: AssetDetails | null;
}

/**
 * Resolve an asset ID to its file path on disk, if the exporting user may read
 * the asset. Returns null if not. An archive is a way of reading every file
 * in it, so what goes in follows the same read rule as the asset routes: a
 * campaign could otherwise name another user's private file and export it.
 */
async function resolveAssetFile(assetId: string, viewer: ExportViewer, campaignId: string): Promise<ArchivedAsset | null> {
  const asset = await prisma.asset.findUnique({ where: { id: assetId } });
  if (!asset) return null;
  if (!(await canReadAsset(asset, viewer.userId, viewer.isAdmin))) return null;

  // asset.filePath is stored as a relative path from the project root (e.g. "uploads/maps/...")
  const fullPath = storedFilePath(asset.filePath);
  if (!fs.existsSync(fullPath)) {
    logger.warn('Asset file not found on disk', { assetId, filePath: asset.filePath, resolvedPath: fullPath });
    return null;
  }

  return {
    filePath: fullPath,
    mimeType: asset.mimeType,
    originalName: asset.originalName,
    type: asset.type,
    fileSize: asset.fileSize,
    details: (asset.scope === 'CAMPAIGN' && asset.campaignId === campaignId) || (asset.scope === 'USER' && asset.uploadedById === viewer.userId)
      ? { name: asset.name, description: asset.description, tags: asset.tags }
      : null,
  };
}

// ── Export service ───────────────────────────────────────────────────────────

export async function prepareCampaignExport(
  campaignId: string,
  viewer: ExportViewer,
  options: ExportOptions = {}
): Promise<PreparedExport> {
  const { includeAudio = false, includeTokens = true } = options;

  // 1. Fetch campaign with all related data
  // Read the completed-round count, map sources and shared fuel budgets
  // together. A concurrent round advance must appear on both sides or neither.
  const { campaign, lightClocks, lightExportTime, groundItems, encounters, awardHistory, partyFile, roomFile } = await prisma.$transaction(async tx => {
    const campaign = await tx.campaign.findUnique({
      where: { id: campaignId },
      include: {
        // Oldest first, so an import makes them in the order they were made
        // and its Map Library lists them as this one does.
        maps: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: {
          illuminationPlan: !!options.includePrivateRooms,
          soundscapes:{where:includeAudio ? {} : {sceneKey:{in:[]}},select:{sceneKey:true,name:true,mix:true},orderBy:{sceneKey:'asc'}},
          soundEmitters: { where: includeAudio ? {} : { sourceKey: { in: [] } }, orderBy: { sourceKey: 'asc' }, select: {
            sourceKey: true, name: true, assetId: true, zonePoints: true, column: true, row: true, radiusFeet: true,
            asset: { select: { type: true, scope: true, campaignId: true, uploadedById: true } },
            spirit: true, dampenWalls: true, volume: true, loop: true, windowSeconds: true, enabled: true,
          } },
        } },
        creatureTemplates: { where: { source: 'custom' } },
        tokenTemplates: true,
        soundCues: { where: includeAudio ? {} : { cueKey: { in: [] } }, orderBy: { cueKey: 'asc' }, select: {
          cueKey:true, assetId:true, name:true, category:true, tags:true, volume:true, favorite:true, windowSeconds:true,
          asset:{ select:{ type:true, scope:true, campaignId:true, uploadedById:true } },
        } },
        ambientVoices: { orderBy: { slot: 'asc' }, select: { slot: true, assetId: true, volume: true, loop: true, fadeMs: true } },
      },
    });

    if (!campaign) throw new Error('Campaign not found');
    if ((options.includeParty || options.includePrivateRooms || campaign.maps.some(map => map.soundEmitters?.length)) && !await tx.campaignMembership.count({
      where: { campaignId, userId: viewer.userId, role:'GM' } })) throw new ArchiveRefusedError('Only the current GM may export private campaign records.');
    let encounters;
    let roomFile;
    if (options.includeEncounters || options.includePrivateRooms) {
      const groups = await tx.encounterGroup.findMany({ where: { campaignId }, orderBy: { id: 'asc' },
        select: { id: true, name: true, description: true, revision: true, members: true } });
      const receipts = await tx.encounterPlacement.findMany({ where: { map: { campaignId } },
        select: { mapId: true, requestId: true, digest: true, tokenIds: true }, orderBy: [{ mapId: 'asc' }, { requestId: 'asc' }] });
      const mapIndices = new Map(campaign.maps.map((map, i) => [map.id, i]));
      const parsed = encounterArchive.safeParse({ version: 1, groups: groups.map(({ name, description, revision, members }) => ({ name, description, revision, members })), placements: receipts.map(({ mapId, ...row }) =>
        ({ ...row, mapIndex: mapIndices.get(mapId) })) });
      if (!parsed.success) throw new ArchiveRefusedError('The prepared encounters or their placement history exceed the archive format.');
      const sources = { creature: new Set(campaign.creatureTemplates.map(c => c.id)),
        template: new Set(campaign.tokenTemplates.filter(t => t.type === 'npc').map(t => t.id)) };
      for (const group of parsed.data.groups) {
        if (group.members.some(member => !sources[member.kind].has(member.sourceId)))
          throw new ArchiveRefusedError('Encounter “' + group.name + '” needs a library entry outside this campaign. Choose a campaign creature or NPC template, or export without encounters.');
      }
      encounters = parsed.data;
      if (options.includePrivateRooms) {
        try { roomFile = await exportPrivateRooms(tx, campaignId, campaign.maps, groups.map(g=>g.id), viewer); }
        catch (error) {
          if (error instanceof CollectionError) throw new ArchiveRefusedError(error.message);
          if (error instanceof ZodError) throw new ArchiveRefusedError('A private room or its treasure has an unsupported record.');
          throw error;
        }
      }
    }
    const lightExportTime = Date.now();
    const ground = (options.includeDroppedLights || options.includeParty) && campaign.gameSystem === 'SHADOWDARK'
      ? await tx.gearLightItem.findMany({ where: { characterId: null, map: { campaignId } },
        select: { sourceId: true, mapId: true, itemId: true, item: true, kind: true } }) : [];
    // A magic item's charges and identity belong to its separate award record.
    // Carrying only its lantern half would make an incomplete physical copy.
    const awards = ground.length ? await tx.awardedMagicItem.findMany({ where: { itemId: { in: ground.map(g => g.itemId) } }, select: { itemId: true } }) : [];
    const tracked = new Set(awards.map(a => a.itemId));
    const groundItems = new Map(ground.filter(g => !tracked.has(g.itemId)).map(g => [g.sourceId, g]));
    const lightClocks = await loadLightClocks(campaign.maps, tx, lightExportTime);
    let partyFile;
    if (options.includeParty) {
      if (!includeTokens || campaign.gameSystem !== 'SHADOWDARK') throw new ArchiveRefusedError('A private party archive requires Shadowdark and map tokens.');
      if (await tx.partyRecovery.count({ where: { campaignId, decision: { equals: Prisma.DbNull } } }))
        throw new ArchiveRefusedError('Finish the pending party review before exporting another private party archive.');
      partyFile = await exportParty(tx, campaignId, campaign.maps, lightClocks, lightExportTime);
    }
    const awardHistory = (options.includeAwardHistory || options.includePrivateRooms) && campaign.gameSystem === 'SHADOWDARK'
      ? exportAwards(await tx.treasureAward.findMany({ where: { campaignId }, orderBy: [{ createdAt: 'asc' }, { requestId: 'asc' }],
        take: MAX_ARCHIVED_AWARDS + 1, select: { requestId: true, digest: true, createdAt: true, summary: true } }), partyFile?.actorIds) : undefined;
    return { campaign, encounters, awardHistory, lightExportTime, groundItems, lightClocks, partyFile, roomFile };
  }, { isolationLevel: 'RepeatableRead' });
  // The campaign's GM, by whom each drawing's share of its map's markup
  // layer is written (drawingShare).
  const gmId = await campaignGmId(prisma, campaignId);

  // 2. Collect all asset IDs we need to include
  const assetIds = new Set<string>();
  const assetMap: Map<string, ArchivedAsset> = new Map();

  /**
   * Register an asset for inclusion. Returns the UUID reference key. With
   * `onlyType`, an asset of any other type is left out.
   */
  async function registerAsset(url: string | null | undefined, onlyType?: 'AUDIO'): Promise<string | null> {
    const id = extractAssetId(url);
    if (!id) return null;
    if (!assetMap.has(id)) {
      const resolved = await resolveAssetFile(id, viewer, campaignId);
      if (resolved && (!onlyType || resolved.type === onlyType)) {
        // Skip audio files unless explicitly included
        if (resolved.type === 'AUDIO' && !includeAudio) return null;
        assetIds.add(id);
        assetMap.set(id, resolved);
      }
    }
    return assetIds.has(id) ? id : null;
  }

  if (partyFile) {
    for (const [i, actor] of partyFile.party.actors.entries()) actor.portrait = await registerAsset(partyFile.portraits[i]);
  }
  // 2b. Sound is used only by the atmosphere: each period's track and the
  // ambient one. Their ids stay in the campaign settings as they are, and
  // the importer points them at its copies of the files.
  const mapSounds = [];
  const soundscapes = [];
  if (includeAudio) {
    for (const [mapIndex, map] of campaign.maps.entries()) {
      const scenes = map.soundscapes.map(s=>({...s,mix:preparedMix.parse(s.mix)}));
      const ids = [...new Set(scenes.flatMap(s=>mixRecordings(s.mix)))];
      if (ids.length) {
        const assets = await prisma.asset.findMany({where:{id:{in:ids}}});
        if (assets.length!==ids.length) throw new ArchiveRefusedError('A saved soundscape needs a missing recording.');
        for (const asset of assets) {
          if (!maySelect(asset,campaignId,viewer.userId) || !await registerAsset(asset.id,'AUDIO'))
            throw new ArchiveRefusedError('A saved soundscape recording is unavailable. Replace it or export without audio.');
        }
      }
      if (scenes.length) soundscapes.push({mapIndex,scenes});
      const sources = [];
      for (const { asset, zonePoints, ...source } of map.soundEmitters) {
        if (!maySelect(asset, campaignId, viewer.userId) || !await registerAsset(source.assetId, 'AUDIO')) throw new ArchiveRefusedError('A map sound is unavailable. Replace it or export without audio.');
        sources.push(zonePoints === null ? source : { ...source, zonePoints });
      }
      if (sources.length) mapSounds.push({ mapIndex, sources });
    }
  }
  const soundboard = [];
  for (const { asset, ...cue } of campaign.soundCues) {
    if (!maySelect(asset, campaignId, viewer.userId) || !await registerAsset(cue.assetId, 'AUDIO'))
      throw new ArchiveRefusedError('A soundboard recording is unavailable. Replace it or export without audio.');
    soundboard.push(cue);
  }
  const ambientLayers = [];
  if (includeAudio) {
    for (const voice of campaign.ambientVoices) {
      if (await registerAsset(voice.assetId, 'AUDIO')) ambientLayers.push(voice);
    }
    for (const id of atmosphereTrackIds(campaign.vibeSettings)) await registerAsset(id, 'AUDIO');
  }

  // 3. Build map data and register map assets
  const mapDataArray: Array<Record<string, unknown>> = [];
  let totalTokenCount = 0;

  const aliases = partyFile || roomFile ? privateArchiveIdentities() : undefined;
  if (aliases && encounters) for (const p of encounters.placements) p.tokenIds = p.tokenIds.map(id=>aliases.token(p.mapIndex,id));
  if (aliases && partyFile) for (const actor of partyFile.party.actors) {
    for (const t of actor.tokens) t.tokenId=aliases.token(t.mapIndex,t.tokenId);
    for (const l of actor.carried) aliases.light(l.mapIndex,l.source);
  }
  for (const [mapIndex,map] of campaign.maps.entries()) {
    const imageRef = await registerAsset(map.imageUrl);
    const baseLayerRef = await registerAsset(map.baseLayerUrl);
    const spiritLayerRef = map.spiritLayerUrl ? await registerAsset(map.spiritLayerUrl) : null;

    // Capture lit holders before map token IDs are replaced with archive aliases.
    const droppedLights = groundItems.size ? exportDroppedLights(map,groundItems,lightClocks,lightExportTime) : undefined;
    const managed = exportManagedLights(map,lightClocks,includeTokens,lightExportTime);
    if (aliases) {
      for (const l of [...(managed?.sources ?? []),...(managed?.roundSources ?? [])]) aliases.light(mapIndex,l);
      for (const row of droppedLights?.items ?? []) {
        aliases.light(mapIndex,row.source);
        row.item.itemId=aliases.groundItem(row.item.itemId!);
      }
    }
    // Register token image assets
    const tokens = includeTokens ? readTokens(map.tokens) : [];
    for (const token of tokens) {
      if (token.imageUrl) {
        const tokenAssetRef = await registerAsset(token.imageUrl);
        if (tokenAssetRef) token.imageUrl = tokenAssetRef;
      }
      // Strip server-specific fields
      if (aliases) token.id=aliases.token(mapIndex,token.id);
      delete token.characterId;
      delete token.controlledBy;
    }
    totalTokenCount += tokens.length;

    mapDataArray.push({
      name: map.name,
      imageAssetRef: imageRef || baseLayerRef,
      spiritLayerAssetRef: spiritLayerRef,
      width: map.width,
      height: map.height,
      gridSize: map.gridSize,
      feetPerSquare: map.feetPerSquare,
      diagonalRule: map.diagonalRule,
      drawnBackground: map.drawnBackground,
      tokens,
      // Empty: releases up to 1.5.4 store an archive's annotations and send
      // them to every member of the campaign, so a drawing for the GM alone
      // must not be here. They drop a key they do not know, such as
      // `drawings`. Map.annotations, which nothing reads, is not written.
      annotations: [],
      // The map's drawings, in drawing order and without their authors, each
      // with the share of the markup layer it counts to.
      drawings: (await prisma.mapDrawing.findMany({ where: { mapId: map.id }, orderBy: [...DRAWING_ORDER] })).map((row) => drawingForArchive(row, gmId)),
      wallSegments: map.wallSegments || [],
      fogData: map.fogData || null,
      lightingEnabled: map.lightingEnabled,
      fogEnabled: map.fogEnabled,
      globalIllumination: map.globalIllumination,
      ...(options.includePrivateRooms && map.illuminationPlan && { illuminationRegions:map.illuminationPlan.regions }),
      ...(map.explorePaths && { explorePaths: true }),
      explorationEnabled: map.explorationEnabled,
      lights: legacyLights(map.lights),
      droppedLights,
      managedLights: managed,
    });
  }

  // 4. Build creatures data (custom only, SRD excluded)
  const creaturesData: Array<Record<string, unknown>> = [];
  for (const creature of campaign.creatureTemplates) {
    const imageRef = creature.imageUrl ? await registerAsset(creature.imageUrl) : null;
    creaturesData.push({
      sourceId: encounters ? creature.id : undefined,
      name: creature.name,
      gameSystem: creature.gameSystem,
      challengeRating: creature.challengeRating,
      creatureType: creature.creatureType,
      alignment: creature.alignment,
      imageAssetRef: imageRef,
      statBlock: creature.statBlock,
      size: creature.size,
      disposition: creature.disposition,
      displayMode: creature.displayMode,
    });
  }

  // 5. Build token templates data
  const tokenTemplatesData: Array<Record<string, unknown>> = [];
  for (const template of campaign.tokenTemplates) {
    const imageRef = template.imageUrl ? await registerAsset(template.imageUrl) : null;
    tokenTemplatesData.push({
      sourceId: encounters ? template.id : undefined,
      name: template.name,
      imageAssetRef: imageRef,
      type: template.type,
      disposition: template.disposition,
      displayMode: template.displayMode,
      size: template.size,
      notes: template.notes,
      hp: template.hp,
      showHpBar: template.showHpBar,
      statBlock: template.statBlock,
      sightRadius: template.sightRadius,
    });
  }

  // 6. Build asset manifest
  const assetManifest: Record<string, Omit<ArchivedAsset, 'filePath' | 'details'> & Partial<AssetDetails>> = {};
  for (const [id, info] of assetMap.entries()) {
    assetManifest[id] = {
      // Cut to what an upload keeps: versions before 1.5.2 stored an upload's
      // name at any length, and an import cannot read an entry whose name is
      // over 500 characters.
      originalName: shortenFileName(info.originalName, MAX_ORIGINAL_NAME_LENGTH),
      mimeType: info.mimeType,
      type: info.type,
      fileSize: info.fileSize,
      ...info.details,
    };
  }

  // 7. Calculate total size
  let totalSizeBytes = 0;
  for (const info of assetMap.values()) {
    totalSizeBytes += info.fileSize;
  }

  // 8. Build manifest
  const manifest = {
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    exportedFrom: `CozyVTT v${process.env.npm_package_version || '1.7.0'}`,
    campaignName: campaign.name,
    gameSystem: campaign.gameSystem || 'NONE',
    mapCount: mapDataArray.length,
    tokenCount: totalTokenCount,
    creatureCount: creaturesData.length,
    tokenTemplateCount: tokenTemplatesData.length,
    assetCount: assetMap.size,
    // Whether the archive holds any sound, which an import window shows.
    privateRoomCount: roomFile?.rooms.length,
    privateSheetCount: partyFile?.party.actors.length,
    awardReceiptCount: awardHistory?.receipts.length,
    includesAudio: [...assetMap.values()].some((a) => a.type === 'AUDIO'),
    totalSizeBytes,
  };

  // 9. Build campaign settings (strip IDs and user references)
  const campaignSettings = {
    encounters, awardHistory, party: partyFile?.party, privateRooms: roomFile,
    name: campaign.name,
    description: campaign.description,
    gameSystem: campaign.gameSystem,
    vibeSettings: campaign.vibeSettings,
    ...(soundscapes.length > 0 && { soundscapes }),
    ...(soundboard.length > 0 && { soundboard }),
    ...(mapSounds.length > 0 && { mapSounds }),
    ...(ambientLayers.length > 0 && { ambientLayers }),
    currentVibe: campaign.currentVibe,
    spiritLayerEnabled: campaign.spiritLayerEnabled,
    spiritLayerStyle: campaign.spiritLayerStyle,
    playersMayDraw: campaign.playersMayDraw,
    ...(campaign.gameSystem === 'SHADOWDARK' && campaign.roundLights && { roundLighting: {
      completed: campaign.lightRound, interrupted: !!campaign.lightEncounter,
      encounterRound: campaign.lightEncounter ? campaign.lightEncounterRound : 0,
    } }),
  };

  // 10. The archive's data files, written before the pictures.
  const dataFiles: Array<{ name: string; content: string }> = [
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { name: 'campaign.json', content: JSON.stringify(campaignSettings, null, 2) },
    // Without indentation, which made a map file several times its size: a
    // map holding all the drawing, fog and walls it may fits in the 10 MB
    // a data file may hold, and an import reads it whole.
    ...mapDataArray.map((map, i) => ({ name: `maps/map-${i}.json`, content: JSON.stringify(map) })),
  ];
  if (creaturesData.length > 0) {
    dataFiles.push({ name: 'creatures/creatures.json', content: JSON.stringify(creaturesData, null, 2) });
  }
  if (tokenTemplatesData.length > 0) {
    dataFiles.push({ name: 'token-templates/templates.json', content: JSON.stringify(tokenTemplatesData, null, 2) });
  }
  const assetManifestFile = { name: 'assets/asset-manifest.json', content: JSON.stringify(assetManifest, null, 2) };

  // 11. Refuse an archive an import would refuse or cut, before sending any
  // of it: more creatures or token templates than an import takes, more
  // files than it reads, a data file larger than it reads, or more bytes
  // than it takes.
  for (const [count, max, many] of [
    [creaturesData.length, IMPORT_LIMITS.MAX_CREATURES, 'custom creatures'],
    [tokenTemplatesData.length, IMPORT_LIMITS.MAX_TOKEN_TEMPLATES, 'token templates'],
  ] as const) {
    if (count > max) {
      throw new ExportTooLargeError(
        `This campaign has ${count.toLocaleString('en-US')} ${many}, more than the ${max.toLocaleString('en-US')} a campaign archive can carry. Delete some it no longer uses, then export again.`
      );
    }
  }
  const entryCount = dataFiles.length + 1 + assetMap.size;
  if (entryCount > IMPORT_LIMITS.MAX_FILE_COUNT) {
    throw new ExportTooLargeError(
      `This campaign would make an archive of ${entryCount.toLocaleString('en-US')} files (one for each map and each picture or sound file), more than the ${IMPORT_LIMITS.MAX_FILE_COUNT.toLocaleString('en-US')} a campaign archive can hold. Remove maps or pictures the campaign no longer uses, then export again.`
    );
  }
  const oversized = [...dataFiles, assetManifestFile].find((f) => Buffer.byteLength(f.content) > IMPORT_LIMITS.MAX_JSON_SIZE_BYTES);
  if (oversized) {
    throw new ExportTooLargeError(
      `The ${dataFileLabel(oversized.name)} in this campaign's archive would be ${megabytes(Buffer.byteLength(oversized.content))}, more than the ${megabytes(IMPORT_LIMITS.MAX_JSON_SIZE_BYTES)} one part of a campaign archive can hold. Remove some, then export again.`
    );
  }
  const dataBytes = [...dataFiles, assetManifestFile].reduce((sum, f) => sum + Buffer.byteLength(f.content), 0);
  const archiveBytes = totalSizeBytes + dataBytes + entryCount * ZIP_BYTES_PER_ENTRY;
  const limit = await getCampaignArchiveSizeLimit();
  if (archiveBytes > limit) {
    const audioBytes = [...assetMap.values()].filter((a) => a.type === 'AUDIO').reduce((sum, a) => sum + a.fileSize, 0);
    const withoutAudio = archiveBytes - audioBytes;
    const advice =
      audioBytes > 0 && withoutAudio <= limit
        ? `Without audio it is ${megabytes(withoutAudio)}: turn off Include audio assets and export again.`
        : 'Remove maps or pictures the campaign no longer uses, then export again.';
    throw new ExportTooLargeError(
      `This campaign's files add up to ${megabytes(archiveBytes)}, more than the ${megabytes(limit)} a campaign archive can hold on this server. ${advice}`
    );
  }

  const safeName = campaign.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
  const filename = `${safeName}-export.cozyvtt`;

  return {
    filename,
    async writeTo(out: Writable): Promise<void> {
      const entries: ZipEntrySource[] = [
        ...dataFiles,
        // Pictures and sound are compressed already; packing them again costs
        // the server time and saves nothing, and stored they take exactly the
        // space the size check above counted. One deleted since it was
        // listed is left out, and an import says its file is missing.
        ...[...assetMap.entries()].map(([id, info]) => ({
          name: assetEntryName(id, info.originalName, info.mimeType),
          file: info.filePath,
          store: true,
          skipIfGone: true,
        })),
        assetManifestFile,
      ];
      // The caller hanging up, or a file that cannot be read, stops it.
      const archiveSize = await writeZipTo(out, entries);

      logger.info('Campaign exported', {
        campaignId,
        mapCount: mapDataArray.length,
        creatureCount: creaturesData.length,
        tokenTemplateCount: tokenTemplatesData.length,
        assetCount: assetMap.size,
        archiveSize,
      });
    },
  };
}

/** The audio assets a campaign's atmosphere names: its periods' tracks, then its ambient track. */
function atmosphereTrackIds(vibeSettings: Parameters<typeof readJsonObject>[0]): string[] {
  const settings = readJsonObject(vibeSettings);
  if (!settings) return [];
  const ids: string[] = [];
  if (Array.isArray(settings.periods)) {
    for (const period of settings.periods) {
      const id = period && typeof period === 'object' ? vibePeriodAudioAssetId((period as Record<string, unknown>).audio) : null;
      if (id) ids.push(id);
    }
  }
  const ambient = settings.atmosphereAudio;
  const ambientId = ambient && typeof ambient === 'object' ? vibePeriodAudioAssetId((ambient as Record<string, unknown>).assetId) : null;
  if (ambientId) ids.push(ambientId);
  return ids;
}

/**
 * The name an asset's file has in the archive: its id, by which an import
 * finds it, and the extension of its original name, or of its format when
 * that name has none or one too long to be one. Older versions stored an
 * upload's own name at any length, so its last dot could start an entry name
 * longer than an import takes (MAX_ARCHIVE_NAME_BYTES).
 */
export function assetEntryName(id: string, originalName: string, mimeType: string): string {
  const ext = path.extname(originalName);
  return `assets/${id}${ext.length > 0 && ext.length <= MAX_EXTENSION_LENGTH ? ext : mimeToExt(mimeType)}`;
}

/** Map MIME type to file extension. */
function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'audio/mpeg': '.mp3',
    'audio/ogg': '.ogg',
    'audio/wav': '.wav',
    'application/pdf': '.pdf',
  };
  return map[mime] || '';
}
