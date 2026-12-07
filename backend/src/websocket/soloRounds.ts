import type { Server } from 'socket.io';
import { bestEffort } from './utils';
import { publishLightChanges } from './managedLights';

export async function sendSoloRoundUpdate(io: Server, campaignId: string, commit?: { state: { round: number }; clockIds: string[] }) {
  io.to(campaignId).emit('solo.round', { campaignId, round: commit?.state.round });
  if (commit?.clockIds.length) {
    await bestEffort('solo round lighting', () => publishLightChanges(io, [], commit.clockIds));
  }
}
