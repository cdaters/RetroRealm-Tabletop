import type { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { discovery, keyedRoom, reviewedDiscovery } from '../validators/mapLocations';
import { exportRoomArtwork } from './roomCollectionArtwork';
import { CollectionError } from './roomCollectionDocuments';
import { openPicture } from '../utils/sharpInput';

type VisibleRow = Pick<z.infer<typeof reviewedDiscovery>, 'title' | 'text' | 'artwork'> & { id: string; grant: string | null };
type Tx = Prisma.TransactionClient;
export type DiscoveryViewer = { userId: string } | { displayHash: string };
export class DisclosureError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

export async function reviewRoomPicture(tx: Tx, details: unknown, gmId: string) {
  const assetId = keyedRoom.shape.details.parse(details).artworkId;
  if (!assetId) return null;
  const asset = await tx.asset.findUnique({ where: { id: assetId }, select: { type: true } });
  const gm = await tx.user.findUnique({ where: { id: gmId }, select: { platformRole: true } });
  if (!gm || (asset?.type !== 'MAP' && asset?.type !== 'TOKEN')) throw new DisclosureError('The saved picture is unavailable.');
  try {
    const [picture] = await exportRoomArtwork(tx, new Map([[assetId, asset.type]]), gmId, gm.platformRole === 'ADMIN');
    const image = await openPicture(Buffer.from(picture.bytes, 'base64'), { limitInputPixels: 36_000_000 });
    // Share only rendered pixels. Original file metadata and library paths stay private.
    const bytes = await image.rotate().resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
    return { assetId, digest: picture.sha256, bytes };
  } catch (error) {
    if (error instanceof CollectionError) throw new DisclosureError(error.message);
    throw new DisclosureError('The saved picture could not be reviewed.');
  }
}

async function visibleRows(campaignId: string, mapId: string, viewer: DiscoveryViewer, grant?: string) {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, currentMapId: mapId, ...('userId' in viewer
      ? { memberships: { some: { userId: viewer.userId } } }
      : { tabletopDisplay: { keyHash: viewer.displayHash } }) },
    select: {
      memberships: { where: { userId: 'userId' in viewer ? viewer.userId : '' }, select: { id: true } },
      currentMap: { select: { locations: {
        where: { published: grant ? { path: ['grant'], equals: grant } : { not: Prisma.DbNull } },
        select: { id: true, published: true }, orderBy: { number: 'asc' },
      } } },
    },
  });
  if (!campaign?.currentMap) return null;
  const membership = campaign.memberships[0]?.id;
  return campaign.currentMap.locations.flatMap<VisibleRow>(({ id, published }) => {
    const entry = reviewedDiscovery.safeParse(published);
    if (entry.success) {
      const share = entry.data;
      const allowed = 'displayHash' in viewer ? share.display === viewer.displayHash :
        !!membership && (share.audience === 'campaign' || share.audience.includes(membership));
      return allowed ? [{ id, title: share.title, text: share.text, grant: share.grant, artwork: share.artwork }] : [];
    }
    const old = discovery.safeParse(published);
    return old.success && membership ? [{ id, ...old.data, grant: null, artwork: null }] : [];
  });
}

export async function visibleDiscoveries(campaignId: string, mapId: string, viewer: DiscoveryViewer) {
  const rows = await visibleRows(campaignId, mapId, viewer);
  return rows?.map(({ id, title, text, grant, artwork }) => ({
    id: grant ?? id, title, text, ...(artwork && { picture: grant! }),
  })) ?? null;
}

export async function discoveryPicture(campaignId: string, mapId: string, viewer: DiscoveryViewer, grant: string) {
  const [entry] = await visibleRows(campaignId, mapId, viewer, grant) ?? [];
  if (!entry?.artwork) return null;
  const record = await prisma.mapLocation.findFirst({
    where: { id: entry.id, mapId, map: { campaign: { memberships: { some: { userId: entry.artwork.gmId, role: 'GM' } } } } },
    select: { details: true },
  });
  if (!record || keyedRoom.shape.details.parse(record.details).artworkId !== entry.artwork.assetId) return null;
  try {
    const picture = await reviewRoomPicture(prisma, record.details, entry.artwork.gmId);
    if (picture?.digest !== entry.artwork.digest) return null;
    // Image rendering can outlast a retraction, map switch, or change of seat.
    return (await visibleRows(campaignId, mapId, viewer, grant))?.length ? picture.bytes : null;
  } catch (error) {
    if (error instanceof DisclosureError) return null;
    throw error;
  }
}
