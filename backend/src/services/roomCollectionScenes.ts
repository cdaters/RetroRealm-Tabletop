import type { Prisma } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { MapSideSchema, GridSizeSchema, FeetPerSquareSchema, MAP_LIMITS, wallWithinMap } from '../validators/maps';
import { WallSegmentsArraySchema } from '../validators/walls';
import { extractAssetId } from '../utils/asset-urls';
import { toJson } from '../utils/prisma-json';
import { CollectionError } from './roomCollectionDocuments';

const title = z.string().trim().min(1).max(MAP_LIMITS.maxNameLength);
export const instanceChoice = z.strictObject({ key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/), name: title });
export const sceneDefinition = z.strictObject({
  namespace: z.string().regex(/^[a-f0-9]{32}$/), id:z.uuid(), name:title, artworkId:z.uuid(),
  width:MapSideSchema('Map width'), height:MapSideSchema('Map height'), gridSize:GridSizeSchema,
  feetPerSquare:FeetPerSquareSchema, diagonalRule:z.enum(['flat','alternating']),
  wallsBlockMovement:z.boolean(), doorReachFeet:z.int().min(0).max(100).nullable(), wallSegments:WallSegmentsArraySchema,
}).refine(scene => scene.wallSegments.every(wall => wallWithinMap(wall,scene)), 'A wall lies outside this scene.');
export type PreparedScene = z.infer<typeof sceneDefinition>;
export const sceneFields = {id:true, name:true, width:true, height:true, gridSize:true, feetPerSquare:true,
  diagonalRule:true, wallsBlockMovement:true, doorReachFeet:true, wallSegments:true, baseLayerUrl:true, imageUrl:true} as const;
type Layout = Prisma.MapGetPayload<{select:typeof sceneFields}>;

export async function exportRoomScene(tx:Prisma.TransactionClient, map:Layout, namespace:string) {
  const artworkId=extractAssetId(map.baseLayerUrl || map.imageUrl);
  if (!artworkId) throw new CollectionError('Choose a map with a base picture in your library.');
  const origin=await tx.mapCollectionOrigin.findUnique({where:{mapId_kind_localId:{mapId:map.id,kind:'scene',localId:map.id}}});
  return sceneDefinition.parse({namespace:origin?.namespace ?? namespace,id:origin?.sourceId ?? map.id, name:map.name, artworkId,
    width:map.width,height:map.height,gridSize:map.gridSize,feetPerSquare:map.feetPerSquare,diagonalRule:map.diagonalRule,
    wallsBlockMovement:map.wallsBlockMovement,doorReachFeet:map.doorReachFeet,wallSegments:map.wallSegments});
}

export function sceneMatches(map:Layout, scene:PreparedScene, name:string, pictureId:string) {
  return map.name===name && extractAssetId(map.baseLayerUrl)===pictureId &&
    map.width===scene.width && map.height===scene.height && map.gridSize===scene.gridSize &&
    map.feetPerSquare===scene.feetPerSquare && map.diagonalRule===scene.diagonalRule &&
    map.wallsBlockMovement===scene.wallsBlockMovement && map.doorReachFeet===scene.doorReachFeet && isDeepStrictEqual(map.wallSegments,scene.wallSegments);
}

export async function createRoomScene(tx:Prisma.TransactionClient, campaignId:string, mapId:string, name:string, scene:PreparedScene, pictureId:string) {
  const imageUrl='/api/assets/maps/'+pictureId;
  await tx.map.create({data:{id:mapId,campaignId,name,imageUrl,baseLayerUrl:imageUrl,width:scene.width,height:scene.height,
    gridSize:scene.gridSize, feetPerSquare:scene.feetPerSquare,diagonalRule:scene.diagonalRule,wallsBlockMovement:scene.wallsBlockMovement,doorReachFeet:scene.doorReachFeet,
    wallSegments:toJson(scene.wallSegments),tokens:[],annotations:[],fogEnabled:true}});
  await tx.mapCollectionOrigin.create({data:{mapId,kind:'scene',localId:mapId,namespace:scene.namespace,sourceId:scene.id}});
}
