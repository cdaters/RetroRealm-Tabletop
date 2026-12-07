import type { Token } from '../websocket/shared';

/** Choose the same personal, individual-token or public-party viewpoint for sight and sound. */
export function sceneAudience(all: Token[], spirit: boolean, playerId?: string, onlyToken?: string) {
  const tokens = all.filter(token => token.visible && token.layer === (spirit ? 'spirit' : 'token'));
  const controls = (token: Token) => onlyToken !== undefined
    ? token.id === onlyToken : !!playerId && token.controlledBy === playerId;
  const party = playerId || onlyToken !== undefined
    ? tokens.filter(controls)
    : tokens.filter(token => (token.type === 'player' || (!token.type && token.characterId)) && !token.obscured);
  return { tokens, party, controls };
}
