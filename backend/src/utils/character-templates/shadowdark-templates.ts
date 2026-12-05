import { GameSystem } from '../../game-systems';
import type { CharacterTemplate } from './types';

export const shadowdarkBlankTemplate: CharacterTemplate = {
  name: 'Blank Character',
  description: 'An empty character sheet for use with Shadowdark RPG',
  gameSystem: GameSystem.SHADOWDARK,
  data: { characterName: 'New Character' },
};

export function getShadowdarkTemplates(): CharacterTemplate[] {
  return [shadowdarkBlankTemplate];
}
