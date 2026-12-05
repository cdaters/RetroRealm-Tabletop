import type { Character } from '@/types';
import type { ShadowdarkCharacterData, ShadowdarkStat } from '@/types/game-systems';
import type { RollMode } from '@/utils/rollModes';
import Button from '../../ui/Button';
import { useSheetRolls, type SheetRollHandler } from '../useSheetRolls';
import { ShadowdarkFields } from './ShadowdarkFields';
import { ShadowdarkHeader, ShadowdarkSections, ShadowdarkSummary } from './ShadowdarkLayout';
import { ShadowdarkRecordedContent } from './ShadowdarkContentChoices';

interface Props {
  character: Character;
  onEdit?: () => void;
  onRoll?: SheetRollHandler;
  rollMode?: RollMode;
  onControlledCheck?: (stat: ShadowdarkStat) => Promise<void>;
}

export function ShadowdarkCharacterView({ character, onEdit, onRoll, rollMode, onControlledCheck }: Props) {
  const sheet = (character.data as ShadowdarkCharacterData | undefined) ?? { characterName: character.name };
  const { rootProps, menu, rollTest } = useSheetRolls(onRoll, character.gameSystem, rollMode);
  return <article className="rounded-lg bg-paper text-ink" {...rootProps}>
    <ShadowdarkHeader sheet={sheet} name={sheet.characterName || character.name} portrait={character.tokenImageUrl}
      owner={sheet.playerName || character.user?.displayName}>
      {onEdit && <Button onClick={onEdit}>Edit</Button>}
    </ShadowdarkHeader>
    <ShadowdarkSummary sheet={sheet} />
    <ShadowdarkSections sheet={sheet} render={section => <>
      <ShadowdarkFields sheet={sheet} section={section} onRoll={onRoll ? rollTest : undefined} onControlledCheck={onControlledCheck} />
      <ShadowdarkRecordedContent section={section} selections={sheet.contentSelections ?? []} />
    </>} />
    {menu}
  </article>;
}
