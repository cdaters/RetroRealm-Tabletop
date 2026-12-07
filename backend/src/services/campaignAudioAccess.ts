import type { Asset, Prisma } from '@prisma/client';

// Personal audio can be offered for playback only by its owner while running this campaign.
export function availableAudio(campaignId: string): Prisma.AssetWhereInput {
  return { type: 'AUDIO', OR: [{ scope: 'GLOBAL' }, { scope: 'CAMPAIGN', campaignId },
    { scope: 'USER', uploadedBy: { campaignMemberships: { some: { campaignId, role: 'GM' } } } }] };
}
export function maySelect(asset: Pick<Asset, 'type' | 'scope' | 'campaignId' | 'uploadedById'>, campaignId: string, user: string) {
  return asset.type === 'AUDIO' && (asset.scope === 'GLOBAL' || (asset.scope === 'CAMPAIGN'
    ? asset.campaignId === campaignId : asset.uploadedById === user));
}
