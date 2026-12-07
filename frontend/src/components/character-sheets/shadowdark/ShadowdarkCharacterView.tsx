import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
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

export function ShadowdarkCharacterView(props: Props) {
  const sheet = props.character.data as ShadowdarkCharacterData | undefined;
  const equipped = sheet?.inventory?.some(row => row.itemId && row.equipped);
  return props.character.campaignId && equipped ? <EquippedCharacterView {...props} /> : <SheetView {...props} />;
}

function EquippedCharacterView(props: Props) {
  const { character } = props;
  const armor = useQuery({ queryKey: ['equipped-armor', character.id, character.updatedAt],
    queryFn: () => api.getEquippedArmor(character.id) });
  return <SheetView {...props} armor={armor.data} armorError={armor.isError} loadingEquipment={armor.isPending} />;
}

function SheetView({ character, onEdit, onRoll, rollMode, onControlledCheck, armor, armorError, loadingEquipment }: Props & {
  armor?: Awaited<ReturnType<typeof api.getEquippedArmor>>;
  armorError?: boolean;
  loadingEquipment?: boolean;
}) {
  const sheet = (character.data as ShadowdarkCharacterData | undefined) ?? { characterName: character.name };
  const { rootProps, menu, rollTest } = useSheetRolls(onRoll, character.gameSystem, rollMode);
  const displayed = {
    ...sheet,
    ...(armor?.modifier && armor.effective !== null ? { ac: armor.effective } : {}),
    ...(armor?.abilityScores && { stats: { ...sheet.stats, ...armor.abilityScores } }),
  };
  return <article className="rounded-lg bg-paper text-ink" {...rootProps}>
    <ShadowdarkHeader sheet={sheet} name={sheet.characterName || character.name} portrait={character.tokenImageUrl}
      owner={sheet.playerName || character.user?.displayName}>
      {onEdit && <Button onClick={onEdit}>Edit</Button>}
    </ShadowdarkHeader>
    <ShadowdarkSummary sheet={displayed} />
    {loadingEquipment && <p role="status" className="px-4 py-2 text-sm">Checking equipped items…</p>}
    {armorError && <p role="status" className="px-4 py-2 text-sm">Equipment adjustments are unavailable. Showing recorded scores and base AC.</p>}
    {armor?.abilityScores && <section aria-label="Recorded and effective ability scores">{Object.entries(armor.abilityScores).map(([stat, value]) =>
      <p key={stat} className="px-4 py-1 text-sm">{stat.toUpperCase()} while equipped · {value}
        {' · recorded '}{sheet.stats?.[stat as ShadowdarkStat] ?? '—'}</p>)}</section>}
    {armor?.review && <p className="px-4 py-2 text-sm">Showing sheet AC. Ask the GM how overlapping equipment effects apply.</p>}
    {armor?.modifier && armor.base !== null ? <p className="px-4 py-2 text-sm">Armor class · sheet {armor.base} {armor.modifier > 0 ? '+' : '−'} {Math.abs(armor.modifier)} = {armor.effective}</p> : null}
    <ShadowdarkSections sheet={sheet} render={section => <>
      <ShadowdarkFields sheet={displayed} weaponBonuses={armor?.weaponBonuses} weaponRollsReady={!loadingEquipment && !armorError} section={section} onRoll={onRoll && !armorError && !loadingEquipment ? rollTest : undefined} onControlledCheck={!loadingEquipment && !armorError ? onControlledCheck : undefined} />
      <ShadowdarkRecordedContent section={section} selections={sheet.contentSelections ?? []} />
    </>} />
    {menu}
  </article>;
}
