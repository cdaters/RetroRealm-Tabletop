import { useState } from 'react';
import type { ShadowdarkCharacterData as Sheet, ShadowdarkHpRecord } from '@/types/game-systems/shadowdark';
import { shadowdarkTalentAllowance, shadowdarkXpThreshold } from '@/utils/rules/shadowdark';
import { digitalRoll } from './builder/generation';
import { proposeLevel, recordedIdentity } from './progression';
import Button from '../../ui/Button';

export default function LevelReview({
  sheet,
  update,
  target,
}: {
  sheet: Sheet;
  update: (patch: Partial<Sheet>) => void;
  target?: number;
}) {
  const [faces, setFaces] = useState('');
  const [override, setOverride] = useState(false);
  const [manualDie, setManualDie] = useState(6);
  const { characterClass: cls, ancestry } = recordedIdentity(sheet);
  const from = sheet.level;
  if (from === undefined || from >= (target ?? 10)) return null;
  const next = from + 1;
  const die = Number(override ? manualDie : cls?.hitDie?.slice(1)) as ShadowdarkHpRecord['die'];
  const threshold = shadowdarkXpThreshold(from);
  const count = ancestry?.hitDieAdvantage ? 2 : 1;
  const owed = shadowdarkTalentAllowance(from, ancestry?.extraStartingTalents);
  const outstanding =
    !!cls?.talents?.length && (sheet.talents?.filter((t) => t.talentRoll?.level === from).length ?? 0) < owed;
  const patch =
    outstanding && !override
      ? undefined
      : proposeLevel(sheet, faces.trim().split(/\s+/).map(Number), die, target !== undefined, override);
  const spells = cls?.spellsKnown?.[next - 1];
  return (
    <details
      className="space-y-2 rounded border border-stone-gray/30 p-3"
      open={target !== undefined || undefined}
    >
      <summary className="cursor-pointer font-medium">Review advancement to level {next}</summary>
      {target === undefined && (
        <p>
          {from === 0
            ? 'Confirm the character survived their first adventure.'
            : `XP ${sheet.xp ?? 0} / ${threshold} required`}
        </p>
      )}
      <label className="block">
        <input
          type="checkbox"
          checked={override}
          onChange={(e) => {
            setManualDie(Number(cls?.hitDie?.slice(1) ?? 6));
            setOverride(e.target.checked);
            setFaces('');
          }}
        />{' '}
        Use a GM ruling for requirements or hit die
      </label>
      {override && (
        <label>
          Hit die{' '}
          <select value={manualDie} onChange={(e) => setManualDie(Number(e.target.value))}>
            {[4, 6, 8, 10, 12].map((d) => (
              <option key={d} value={d}>
                d{d}
              </option>
            ))}
          </select>
        </label>
      )}
      {!cls && !override && <p>Select the character’s class in Identity or enter a GM ruling.</p>}
      {outstanding && !override && (
        <p>Record the talent for the current level in Features, or choose a GM ruling.</p>
      )}
      <label className="block">
        {count === 2 ? 'Both hit dice' : 'Hit die result'} {die ? `(d${die})` : ''}
        <input
          className="input-cozy block"
          value={faces}
          onChange={(e) => setFaces(e.target.value)}
          placeholder={count === 2 ? 'e.g. 2 4' : 'e.g. 4'}
        />
      </label>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={!die}
        onClick={() => {
          if (die) setFaces(digitalRoll(count, die).join(' '));
        }}
      >
        Roll hit dice
      </Button>
      <p>
        Talent rolls at level {next} · {shadowdarkTalentAllowance(next, ancestry?.extraStartingTalents)}.
        Record the result in Features.
      </p>
      {spells && (
        <p>
          Spells known by tier at level {next} · {spells.join(' / ')}. Review spells in Magic.
        </p>
      )}
      {!!cls?.resources?.length && <p>Review class resource uses in Magic before saving.</p>}
      {patch && (
        <p>
          Level {from} → {next} · XP {sheet.xp ?? 0} → 0 · maximum HP {sheet.hp?.maximum ?? 'unrecorded'} →{' '}
          {patch.hp?.maximum}
          {patch.title !== sheet.title && ` · title ${sheet.title || 'unrecorded'} → ${patch.title}`}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        disabled={!patch}
        onClick={() => {
          if (patch) {
            update(patch);
            setFaces('');
            setOverride(false);
          }
        }}
      >
        Apply level {next} to draft
      </Button>
    </details>
  );
}
