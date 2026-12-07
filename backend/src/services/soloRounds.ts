import type { Prisma } from '@prisma/client';
import { getState } from '../websocket/initiativeState';
import { managedLights } from '../utils/mapLights';
import { withMapsLocked } from '../utils/mapTokens';

const fields = {
  gameSystem: true, soloWorkspaceEnabled: true, roundLights: true,
  lightRound: true, lightEncounter: true, lightEncounterRound: true,
} as const;

type CampaignRound = Prisma.CampaignGetPayload<{ select: typeof fields }>;
export class SoloRoundError extends Error {}
export const initiativeCommands = new Set<string>();

function view(campaign: CampaignRound, id: string) {
  const encounter = campaign.lightEncounter;
  return {
    enabled: campaign.roundLights,
    round: campaign.lightRound,
    combat: getState(id).active || encounter !== null,
    recovery: encounter && getState(id).group?.encounter !== encounter ? encounter : null,
  };
}

async function withRounds<T>(id: string, act: (tx: Prisma.TransactionClient, campaign: CampaignRound) => Promise<T>) {
  return withMapsLocked(['!lighting:' + id], async tx => {
    const campaign = await tx.campaign.findUniqueOrThrow({ where: { id }, select: fields });
    return act(tx, campaign);
  });
}

export function soloRoundState(id: string, enabled?: boolean) {
  return withRounds(id, async (tx, campaign) => {
    if (campaign.gameSystem !== 'SHADOWDARK' || !campaign.soloWorkspaceEnabled) {
      throw new SoloRoundError('Enable the SoloDark workspace to manage round-based lights.');
    }
    if (enabled === undefined || enabled === campaign.roundLights) return view(campaign, id);
    if (initiativeCommands.has(id) || getState(id).active || campaign.lightEncounter) {
      throw new SoloRoundError('End or recover the current encounter before changing fuel units.');
    }
    const maps = await tx.map.findMany({ where: { campaignId: id }, select: { lights: true } });
    if (maps.some(map => managedLights(map.lights).some(light => light.management.fuel))) {
      throw new SoloRoundError('Remove existing fueled sources before changing fuel units.');
    }
    const updated = await tx.campaign.update({ where: { id }, data: { roundLights: enabled }, select: fields });
    return view(updated, id);
  });
}

async function spendRound(tx: Prisma.TransactionClient, id: string, completedCombatRound?: number) {
  const campaign = await tx.campaign.update({
    where: { id }, select: fields,
    data: { lightRound: { increment: 1 }, lightEncounterRound: completedCombatRound },
  });
  const clocks = await tx.lightClock.updateManyAndReturn({
    where: { campaignId: id, remainingRounds: { gt: 0 }, roundPaused: false },
    data: { remainingRounds: { decrement: 1 }, revision: { increment: 1 } }, select: { id: true },
  });
  return { state: view(campaign, id), clockIds: clocks.map(clock => clock.id) };
}

export function advanceExploration(id: string, expectedRound: number) {
  return withRounds(id, async (tx, campaign) => {
    if (!campaign.roundLights || !campaign.soloWorkspaceEnabled) throw new SoloRoundError('Enable round-based lights first.');
    if (initiativeCommands.has(id) || campaign.lightEncounter || getState(id).active) {
      throw new SoloRoundError('Finish the encounter before advancing exploration.');
    }
    if (campaign.lightRound !== expectedRound) throw new SoloRoundError('That exploration round has already changed.');
    return spendRound(tx, id);
  });
}

export function beginRoundCombat(id: string, encounter?: string) {
  return withRounds(id, async (tx, campaign) => {
    if (!campaign.roundLights) return;
    if (campaign.lightEncounter) throw new SoloRoundError('End or recover the current encounter first.');
    if (!encounter) throw new SoloRoundError('Choose group initiative or Chaos Mode for round-based lights.');
    await tx.campaign.update({
      where: { id }, data: { lightEncounter: encounter, lightEncounterRound: 0 },
    });
  });
}

export function advanceRoundCombat(id: string, encounter: string, completed: number) {
  return withRounds(id, async (tx, campaign) => {
    if (!campaign.roundLights) return undefined;
    if (campaign.lightEncounter !== encounter || campaign.lightEncounterRound < completed - 1) {
      throw new SoloRoundError('The saved encounter round has changed. Recover the encounter before continuing.');
    }
    if (campaign.lightEncounterRound >= completed) return undefined;
    return spendRound(tx, id, completed);
  });
}

export function releaseRoundCombat(id: string, encounter: string, recover = false) {
  return withRounds(id, async (tx, campaign) => {
    if (recover && (initiativeCommands.has(id) || getState(id).active || campaign.lightEncounter !== encounter)) {
      throw new SoloRoundError('The encounter has changed. Refresh the round controls.');
    }
    if (campaign.lightEncounter !== encounter) return view(campaign, id);
    const updated = await tx.campaign.update({
      where: { id }, select: fields, data: { lightEncounter: null, lightEncounterRound: 0 },
    });
    return view(updated, id);
  });
}

export function updateSoloWorkspace(id: string, enabled: boolean) {
  return withRounds(id, async (tx, campaign) => {
    if (campaign.gameSystem !== 'SHADOWDARK') return false;
    if (!enabled && campaign.roundLights) {
      throw new SoloRoundError('Turn off round-based lights before disabling SoloDark tools.');
    }
    await tx.campaign.update({ where: { id }, data: { soloWorkspaceEnabled: enabled } });
    return true;
  });
}
