import type { Server } from 'socket.io';
import { prisma } from '../config/database';
import { loadLightClocks } from '../services/lightClocks';
import { mapsUsingLightClocks } from '../services/managedLights';
import { createTurnQueue } from '../utils/turnQueue';
import { lightsForMap } from '../utils/mapLights';
import { emitToMapReadersAs } from './utils';
import { broadcastMapData } from './shared';

type MapAddress = { id: string; campaignId: string };

const mapSends = createTurnQueue();

/** Send committed lighting to the table, or privately to GMs preparing a map. */
export async function publishLightChanges(
  io: Server,
  maps: MapAddress[],
  clockIds: string[] = []
): Promise<void> {
  const affected = new Map([...maps, ...await mapsUsingLightClocks(clockIds)].map((map) => [map.id, map]));
  for (const map of affected.values()) await publishMap(map);

  async function publishMap({ id, campaignId }: MapAddress): Promise<void> {
    const release = await mapSends.turnFor(id);
    try {
      const map = await prisma.map.findFirst({
        where: { id, campaignId },
        include: { campaign: { select: { currentMapId: true } } },
      });
      if (!map) return;
      if (map.campaign.currentMapId === id) {
        await broadcastMapData(io, campaignId, map);
      } else {
        const lights = lightsForMap(map, await loadLightClocks([map]), true, false, Date.now());
        await emitToMapReadersAs(io, campaignId, id, 'lights:replaced', (role) =>
          role === 'GM' ? { event: 'lights:replaced', data: { mapId: id, lights } } : null
        );
      }
    } finally {
      release();
    }
  }
}
