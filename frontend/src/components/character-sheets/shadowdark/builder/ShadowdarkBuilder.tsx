import LevelReview from '../LevelReview';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import Button from '../../../ui/Button';
import Modal from '../../../ui/Modal';
import type { BuilderEntry } from '@/types/shadowdark-builder';
import { ShadowdarkFields } from '../ShadowdarkFields';
import { ShadowdarkRecordedContent } from '../ShadowdarkContentChoices';
import { ShadowdarkHeader, ShadowdarkSections, ShadowdarkSummary } from '../ShadowdarkLayout';
import { shadowdarkTalentAllowance, shadowdarkTalentResult } from '@/utils/rules/shadowdark';
import {
  digitalRoll,
  permitted,
  prepare,
  randomEntry,
  randomStartingSpells,
  tableEntry,
  stats,
  type Inputs,
  type Prepared,
} from './generation';

const field = 'input-cozy block w-full min-w-0';
const identities = ['ancestry', 'class', 'background', 'alignment', 'deity', 'patron', 'language'] as const;
type Identity = (typeof identities)[number];
type Picks = Partial<Record<Identity, string>>;
export function ShadowdarkBuilder({
  initialName,
  campaignId,
  template,
  back,
  confirm,
}: {
  initialName: string;
  campaignId?: string;
  template?: boolean;
  back: () => void;
  confirm: (draft: Prepared) => Promise<void>;
}) {
  const catalog = useQuery({
    queryKey: ['shadowdark-builder', campaignId ?? 'personal'],
    queryFn: () => api.shadowdarkBuilderIndex(campaignId),
    retry: false,
  });
  const catalogEntries = catalog.data ?? [];
  const entries = catalogEntries.filter(entry => !entry.choiceOf);
  const [name, setName] = useState(initialName);
  const [targetLevel, setTargetLevel] = useState(1);
  const level: 0 | 1 = targetLevel === 0 ? 0 : 1;
  const [method, setMethod] = useState<Inputs['method']>('guided');
  const [picks, setPicks] = useState<Picks>({});
  const [faces, setFaces] = useState<Partial<Record<Identity, number>>>({});
  const [scores, setScores] = useState<string[]>(stats.map(() => ''));
  const [hp, setHp] = useState(''),
    [wealth, setWealth] = useState(''),
    [count, setCount] = useState(''),
    [gear, setGear] = useState('');
  const [purchases, setPurchases] = useState<string[]>([]),
    [item, setItem] = useState(''),
    [weapon, setWeapon] = useState('');
  const [languagePicks, setLanguagePicks] = useState<string[]>([]),
    [mastery, setMastery] = useState('');
  const [spells, setSpells] = useState<string[]>([]),
    [manual, setManual] = useState(false);
  const [talents, setTalents] = useState<{ dice: string; choice: string }[]>([]);
  const [raw, setRaw] = useState<Inputs['diceSource']>(),
    [draft, setDraft] = useState<Prepared>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false);
  const previousReview = useRef<{ inputs: string; sheet: Prepared } | undefined>(undefined);
  const byId = (id?: string) => entries.find((e) => e.id === id);
  const cls = level ? byId(picks.class) : undefined,
    ancestry = byId(picks.ancestry);
  const classSource = useQuery({
    queryKey: ['shadowdark-builder-class', campaignId, cls?.id, cls?.revision],
    enabled: !!cls,
    queryFn: () => api.shadowdarkBuilderChoice(campaignId, cls!.id, cls!.revision),
  });
  const classDef = classSource.data?.definition;
  const allowance = shadowdarkTalentAllowance(level, ancestry?.extraTalents);
  function talentAt(i: number, patch: Partial<{ dice: string; choice: string }>) {
    setTalents((old) =>
      Array.from({ length: allowance }, (_, j) => ({
        ...{ dice: '', choice: '' },
        ...old[j],
        ...(i === j ? patch : {}),
      })),
    );
  }
  const availableGear = entries.filter((e) => e.category === 'equipment');
  const die = Number(cls?.hitDie?.slice(1));
  const languageGroups = (a?: BuilderEntry, c?: BuilderEntry) =>
    [...(a?.guidance?.languageGroups ?? []), ...(c?.guidance?.languageGroups ?? [])].flatMap((g) =>
      Array.from({ length: g.count }, () => g.options),
    );
  const grantedSpells = new Set(cls?.guidance?.grantedSpellIds?.map(id =>
    catalogEntries.find(entry => entry.id === id)?.choiceOf ?? id));
  const applicableSpells = entries.filter(
    (e) =>
      level &&
      e.category === 'spell' &&
      !grantedSpells.has(e.id) &&
      (manual || (e.tier === 1 && e.lists?.some((list) => list.toLowerCase() === cls?.name.toLowerCase()))),
  );
  const noteDice = (source: 'physical' | 'digital') =>
    setRaw((old) => (!old || old === source ? source : 'mixed'));
  function identity(category: Identity, id: string, face?: number) {
    setFaces((old) => ({ ...old, [category]: face }));
    setPicks((p) => ({ ...p, [category]: id }));
    if (category === 'class') {
      setTalents([]);
      setSpells([]);
      setWeapon('');
      setHp('');
    }
    if (category === 'ancestry') setHp('');
  }
  function rollStarting() {
    noteDice('digital');
    const next = { ...picks };
    const nextFaces: Partial<Record<Identity, number>> = {};
    if (method === 'random')
      for (const cat of ['ancestry', 'class', 'alignment', 'background'] as const) {
        if (cat !== 'class' || level)
          next[cat] =
            randomEntry(entries, cat, (n, s) => {
              const r = digitalRoll(n, s);
              nextFaces[cat] = r[0];
              return r;
            }) ?? '';
      }
    if (method === 'random') {
      const chosenClass = level ? byId(next.class) : undefined,
        chosenAncestry = byId(next.ancestry);
      if (chosenClass?.guidance?.requiresDeity) {
        const allowed = entries.filter(
          (e) => e.category === 'deity' && e.guidance?.deityAlignment === byId(next.alignment)?.name,
        );
        const faces = allowed.flatMap((e) =>
          Array.from(
            { length: (e.guidance?.randomRange?.[1] ?? 1) - (e.guidance?.randomRange?.[0] ?? 1) + 1 },
            (_, i) => ({ id: e.id, face: (e.guidance?.randomRange?.[0] ?? 1) + i }),
          ),
        );
        const result = faces.length ? faces[digitalRoll(1, faces.length)[0] - 1] : undefined;
        next.deity = result?.id;
        nextFaces.deity = result?.face;
      }
      const known = new Set([
        ...(chosenAncestry?.guidance?.startingLanguages ?? []),
        ...(chosenClass?.guidance?.startingLanguages ?? []),
      ]);
      setLanguagePicks(
        languageGroups(chosenAncestry, chosenClass).map((group) => {
          const available = entries.filter(
            (e) => e.category === 'language' && group.includes(e.name) && !known.has(e.name),
          );
          const language = available.length ? available[digitalRoll(1, available.length)[0] - 1] : undefined;
          if (language) known.add(language.name);
          return language?.id ?? '';
        }),
      );
    }
    setFaces(nextFaces);
    setPicks(next);
    setScores(stats.map(() => digitalRoll(3, 6).join(' ')));
    const selectedClass = byId(next.class),
      sides = Number(selectedClass?.hitDie?.slice(1));
    setTalents(
      Array.from({ length: shadowdarkTalentAllowance(level, byId(next.ancestry)?.extraTalents) }, () => ({
        dice: digitalRoll(2, 6).join(' '),
        choice: '',
      })),
    );
    if (level && sides) setHp(digitalRoll(byId(next.ancestry)?.advantage ? 2 : 1, sides).join(' '));
    if (level && method === 'guided') setWealth(digitalRoll(2, 6).join(' '));
    if (!level) {
      const n = digitalRoll(1, 4)[0];
      setCount(String(n));
      setGear(digitalRoll(n, 12).join(' '));
    }
    if (level && method === 'random') {
      setSpells(randomStartingSpells(entries, selectedClass, digitalRoll));
      const options = availableGear.filter((e) => e.capability === 'weapon' && permitted(e, selectedClass));
      setWeapon(options.length ? options[digitalRoll(1, options.length)[0] - 1].id : '');
    }
  }
  function applicableIdentity(cat: Identity) {
    if (cat === 'class') return level > 0;
    if (cat === 'patron') return level > 0 && (manual || !!cls?.guidance?.requiresPatron);
    return true;
  }
  function sourceSelect(cat: Identity) {
    const table = entries.filter((e) => e.category === cat && e.guidance?.randomRange);
    const sides = Math.max(0, ...table.map((e) => e.guidance!.randomRange![1]));
    return (
      <div key={cat}>
        <label className="block text-sm capitalize">
          {cat === 'language' ? 'Additional language' : cat}
          <select className={field} value={picks[cat] ?? ''} onChange={(e) => identity(cat, e.target.value)}>
            <option value="">Choose {cat}</option>
            {entries.filter((e) => e.category === cat).map(option)}
          </select>
        </label>
        {method === 'random' && sides > 0 && (
          <label className="text-xs">
            {cat} table die (d{sides})
            <input
              type="number"
              className={field}
              min={1}
              max={sides}
              value={faces[cat] ?? ''}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                identity(cat, tableEntry(entries, cat, n)?.id ?? '', Number.isFinite(n) ? n : undefined);
                noteDice('physical');
              }}
            />
          </label>
        )}
      </div>
    );
  }
  function option(e: BuilderEntry) {
    return (
      <option key={e.id} value={e.id}>
        {e.choiceLabel ?? e.name}
      </option>
    );
  }
  function rolled(label: string, value: string, change: (v: string) => void, sides: number, n: number) {
    return (
      <label className="block text-sm">
        {label}
        <span className="flex gap-1">
          <input
            aria-label={label}
            className={field}
            value={value}
            maxLength={40}
            onChange={(e) => {
              change(e.target.value);
              noteDice('physical');
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!n || !sides}
            aria-label={'Roll ' + label}
            onClick={() => {
              change(digitalRoll(n, sides).join(' '));
              noteDice('digital');
            }}
          >
            Roll
          </Button>
        </span>
      </label>
    );
  }
  async function review() {
    if (lock.current) return;
    setError('');
    if (name.trim().length < 2) {
      setError('Enter a name of at least two characters.');
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const selected = [...identities.filter(applicableIdentity).flatMap(cat => picks[cat] ? [picks[cat]!] : []),
        ...spells.filter(id => applicableSpells.some(spell => spell.id === id))];
      const inputs: Inputs = {
        name,
        level,
        method,
        stats: scores,
        hp,
        wealth,
        count,
        gearDice: gear,
        selected,
        purchases,
        weapon,
        mastery,
        languagePicks,
        manual,
        talents,
        identityRolls:
          method === 'random'
            ? Object.entries(faces).flatMap(([category, face]) => {
                const id = picks[category as Identity];
                return face && id ? [{ category, face, id }] : [];
              })
            : undefined,
        diceSource: raw ?? 'physical',
      };
      const signature = JSON.stringify([inputs, entries.map((e) => [e.id, e.packVersion])]);
      if (previousReview.current?.inputs === signature) {
        setDraft(previousReview.current.sheet);
        return;
      }
      const result = await prepare(inputs, catalogEntries, (e) =>
        api.shadowdarkBuilderChoice(campaignId, e.id, e.revision),
      );
      previousReview.current = { inputs: signature, sheet: result };
      setDraft(result);
    } catch (cause) {
      setError(
        apiErrorMessage(cause) || (cause instanceof Error ? cause.message : 'Unable to prepare this sheet.'),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function save() {
    if (!draft || lock.current) return;
    if (draft.level !== targetLevel) { setError(`Review each level through level ${targetLevel} before saving.`); return; }
    const clsDef = draft.contentSelections?.find((s) => s.definition.category === 'class')?.definition;
    const expected = level ? shadowdarkTalentAllowance(level, ancestry?.extraTalents) : 0;
    if (
      !manual &&
      clsDef?.category === 'class' &&
      clsDef.talents?.length &&
      (draft.talents?.filter((t) => t.talentRoll?.level === 1).length ?? 0) < expected
    ) {
      setError(`Record ${expected} starting talent roll(s) in Features, or enable a GM override.`);
      return;
    }
    if (
      !manual &&
      targetLevel === 1 && cls?.spellsKnown &&
      (draft.spells?.length ?? 0) !== (cls.spellsKnown[0] ?? 0) + (cls.guidance?.grantedSpellIds?.length ?? 0)
    ) {
      setError('Complete starting spells in Magic or enable a GM override.');
      return;
    }
    if (!manual && clsDef?.category === 'class' && targetLevel > 1) {
      for(let n=1;n<=targetLevel;n++) {
        if(clsDef.talents?.length && (draft.talents?.filter(t=>t.talentRoll?.level===n).length ?? 0) < shadowdarkTalentAllowance(n,ancestry?.extraTalents)) {
          setError(`Review the talent earned at level ${n}, or enable manual completion.`); return;
        }
      }
      const expected=clsDef.spellsKnown?.[targetLevel-1];
      if(expected?.some((needed,index)=>(draft.spells?.filter(spell=>spell.tier===index+1).length ?? 0)<needed)) {
        setError('Review spells known by tier in Magic, or enable manual completion.'); return;
      }
    }
    if (!manual && clsDef?.category === 'class' && clsDef.weaponMastery && !draft.mastery?.length) {
      setError('Choose a weapon mastery in Combat, or enable a GM override.');
      return;
    }
    if (!draft.characterName.trim()) {
      setError('Enter a character name.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await confirm({
        ...draft,
        generation: draft.generation && { ...draft.generation, override: manual || draft.generation.override },
        notes: manual && !draft.notes ? 'Starting choices used a GM override.' : draft.notes,
        inventoryChoices: draft.inventoryChoices?.filter((c) =>
          draft.inventory?.some((i) => i.itemId === c.itemId && i.equipment?.definition.id === c.id),
        ),
      });
    } catch (cause) {
      setError(
        apiErrorMessage(cause) || (cause instanceof Error ? cause.message : 'Unable to save this sheet.'),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      title={draft ? 'Review starting sheet' : 'Build a Shadowdark character'}
      onClose={back}
      size="xl"
      closeDisabled={busy}
    >
      <div className="space-y-4">
        {error && (
          <p role="alert" className="text-danger-ink">
            {error}
          </p>
        )}
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {draft ? (
            <>
              <ShadowdarkHeader sheet={draft} name={draft.characterName} />
              <ShadowdarkSummary sheet={draft} />
              {targetLevel > 1 && <LevelReview key={draft.level} sheet={draft} target={targetLevel} update={patch => setDraft(old => old && {...old,...patch})} />}
              <p className="text-sm">
                Review the sheet before {template ? 'publishing it for the instance' : 'creating the character'}
                . In Features, record starting talent dice and choices. Use Combat for weapon mastery and Magic
                for spells and resources. Record situational benefits and patron boons in the sheet.
              </p>
              {targetLevel>1 && (draft.level ?? 1)>1 && cls && <details>
                <summary>Choose additional class spells</summary>
                {entries.filter(e=>e.category==='spell' && e.lists?.some(l=>l.toLowerCase()===cls.name.toLowerCase()) &&
                  !draft.spells?.some(spell=>spell.name===e.name)).map(e=><Button type="button" key={e.id} size="sm" variant="secondary" disabled={busy} onClick={async()=>{
                  setBusy(true);try{
                    const snapshot=await api.shadowdarkBuilderChoice(campaignId,e.id,e.revision);
                    const def=snapshot.definition;
                    if(def.category==='spell')setDraft(current=>current && !current.spells?.some(sp=>sp.name===def.name) ? {...current,
                      spells:[...(current.spells ?? []),{name:def.name,tier:def.tier}],
                      contentChoices:[...(current.contentChoices ?? []),{id:def.id,revision:def.revision}],
                      contentSelections:[...(current.contentSelections ?? []),snapshot]} :current);
                  }catch(err){setError(apiErrorMessage(err)||'Could not read this spell source.');}finally{setBusy(false);}
                }}>{e.choiceLabel ?? e.name} · tier {e.tier}</Button>)}
              </details>}
              <ShadowdarkSections
                sheet={draft}
                editing
                render={(section) => (
                  <>
                    <ShadowdarkFields building
                      sheet={draft}
                      section={section}
                      update={(patch) => setDraft((old) => old && { ...old, ...patch })}
                    />
                    <ShadowdarkRecordedContent section={section} selections={draft.contentSelections ?? []} />
                  </>
                )}
              />
            </>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  Name
                  <input
                    className={field}
                    value={name}
                    maxLength={200}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  Starting level
                  <select
                    className={field}
                    value={targetLevel}
                    onChange={(e) => setTargetLevel(Number(e.target.value))}
                  >
                    <option value={0}>Level 0</option>
                    {Array.from({length:10},(_,i) => <option key={i+1} value={i+1}>Level {i+1}</option>)}
                  </select>
                </label>
                <label>
                  Creation method
                  <select
                    className={field}
                    value={method}
                    onChange={(e) => setMethod(e.target.value as Inputs['method'])}
                  >
                    <option value="guided">Guided creation</option>
                    <option value="random">Random character</option>
                  </select>
                </label>
              </div>
              {catalog.isLoading ? (
                <p role="status">Loading enabled sources…</p>
              ) : catalog.isError ? (
                <p role="alert">
                  Could not load creation sources.{' '}
                  <button type="button" onClick={() => void catalog.refetch()}>
                    Retry
                  </button>
                </p>
              ) : (
                !entries.length && (
                  <p>No sources enabled here. Choose a GM override to complete the sheet by hand.</p>
                )
              )}
              <Button variant="secondary" disabled={catalog.isLoading} onClick={rollStarting}>
                {method === 'random' ? 'Generate random starting rolls' : 'Roll starting dice'}
              </Button>
              <div className="grid gap-3 sm:grid-cols-3">
                {identities.filter(applicableIdentity).map(sourceSelect)}
              </div>
              {languageGroups(ancestry, cls).map((group, i) => (
                <label key={i}>
                  Source language choice {i + 1}
                  <select
                    className={field}
                    value={languagePicks[i] ?? ''}
                    onChange={(e) =>
                      setLanguagePicks((old) => {
                        const next = [...old];
                        next[i] = e.target.value;
                        return next;
                      })
                    }
                  >
                    <option value="">Choose language</option>
                    {entries.filter((e) => e.category === 'language' && group.includes(e.name)).map(option)}
                  </select>
                </label>
              ))}
              {classDef?.category === 'class' && classDef.weaponMastery && (
                <label>
                  Starting weapon mastery
                  <select className={field} value={mastery} onChange={(e) => setMastery(e.target.value)}>
                    <option value="">Choose in Combat during review</option>
                    {availableGear.filter((e) => e.capability === 'weapon' && permitted(e, cls)).map(option)}
                  </select>
                </label>
              )}
              {classDef?.category === 'class' && (
                <div className="text-sm">
                  <p>
                    <strong>{classDef.name}</strong> · {classDef.hitDie} hit die
                  </p>
                  <p>Weapons · {classDef.weapons}</p>
                  <p>Armor · {classDef.armor}</p>
                  {classDef.talentNote && <p>{classDef.talentNote}</p>}
                </div>
              )}
              <p className="text-sm">
                Enter the three dice in order for each score. If every score is below 14, you may roll a new
                set.
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                {stats.map((s, i) => (
                  <div key={s}>
                    {rolled(
                      s.toUpperCase() + ' dice',
                      scores[i],
                      (v) => setScores((old) => old.map((x, j) => (i === j ? v : x))),
                      6,
                      3,
                    )}
                  </div>
                ))}
              </div>
              {level === 1 && die > 0 && rolled('Hit point dice', hp, setHp, die, ancestry?.advantage ? 2 : 1)}
              {level === 1 &&
                classDef?.category === 'class' &&
                !!classDef.talents?.length &&
                Array.from({ length: allowance }, (_, i) => {
                  const row = talents[i] ?? { dice: '', choice: '' };
                  const result = shadowdarkTalentResult(
                    classDef.talents ?? [],
                    row.dice
                      .trim()
                      .split(/[\s,]+/)
                      .map(Number),
                  );
                  const options =
                    result?.statIncrease ??
                    (result?.benefit === 'choose-melee-ranged' ? ['melee', 'ranged'] : undefined);
                  return (
                    <div key={i} className="space-y-2">
                      {rolled(
                        'Talent ' + (i + 1) + ' dice',
                        row.dice,
                        (v) => talentAt(i, { dice: v, choice: '' }),
                        6,
                        2,
                      )}
                      {result && <p>{result.effect}</p>}
                      {options ? (
                        <label>
                          Talent choice
                          <select
                            className={field}
                            value={row.choice}
                            onChange={(e) => talentAt(i, { choice: e.target.value })}
                          >
                            <option value="">Choose</option>
                            {options.map((v) => (
                              <option key={v} value={v}>
                                {v.toUpperCase()}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        result && (
                          <label>
                            Choice or ruling
                            <input
                              className={field}
                              value={row.choice}
                              maxLength={120}
                              onChange={(e) => talentAt(i, { choice: e.target.value })}
                            />
                          </label>
                        )
                      )}
                    </div>
                  );
                })}
              {level === 0 && (
                <>
                  {rolled('Number of items (d4)', count, setCount, 4, 1)}
                  {rolled(
                    'Starting items (d12 each)',
                    gear,
                    setGear,
                    12,
                    Math.min(4, Math.max(0, Number(count) || 0)),
                  )}
                </>
              )}
              {level === 1 && method === 'guided' && (
                <>
                  {rolled('Starting wealth dice (2d6 × 5 gp)', wealth, setWealth, 6, 2)}
                  <label>
                    Equipment to buy
                    <select className={field} value={item} onChange={(e) => setItem(e.target.value)}>
                      <option value="">Choose equipment</option>
                      {availableGear
                        .filter((e) => e.guidance?.priceCp !== undefined && (manual || permitted(e, cls)))
                        .map((e) => (
                          <option key={e.id} value={e.id}>
                            {e.choiceLabel ?? e.name} · {e.guidance!.priceCp} cp
                          </option>
                        ))}
                    </select>
                  </label>
                  <Button
                    variant="secondary"
                    disabled={!item}
                    onClick={() => setPurchases((p) => [...p, item])}
                  >
                    Add purchase
                  </Button>
                  {purchases.map((id, i) => (
                    <div key={i} className="flex justify-between">
                      {byId(id)?.name}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setPurchases((p) => p.filter((_, j) => j !== i))}
                      >
                        Remove purchase
                      </Button>
                    </div>
                  ))}
                </>
              )}
              {level === 1 && method === 'random' && (
                <label>
                  Starting weapon
                  <select className={field} value={weapon} onChange={(e) => setWeapon(e.target.value)}>
                    <option value="">Choose weapon</option>
                    {availableGear
                      .filter((e) => e.capability === 'weapon' && (manual || permitted(e, cls)))
                      .map(option)}
                  </select>
                  <span className="text-sm">
                    Random level-one gear includes a crawling kit, one weapon, eligible leather armor and 5 gp.
                  </span>
                </label>
              )}
              {level === 1 && applicableSpells.length > 0 && (
                <details>
                  <summary>Starting spells · {spells.length} selected</summary>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {applicableSpells.map((e) => (
                      <label key={e.id}>
                        <input
                          type="checkbox"
                          checked={spells.includes(e.id)}
                          onChange={(ev) =>
                            setSpells((s) => (ev.target.checked ? [...s, e.id] : s.filter((id) => id !== e.id)))
                          }
                        />{' '}
                        {e.choiceLabel ?? e.name}
                      </label>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
          <label className="block text-sm">
            <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} /> GM override
            or manual completion
          </label>
        </fieldset>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={back}>
            Cancel builder
          </Button>
          {draft && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (previousReview.current) previousReview.current.sheet = draft;
                setDraft(undefined);
                setError('');
              }}
            >
              Return to starting choices
            </Button>
          )}
          <Button
            disabled={busy || (!draft && catalog.isLoading)}
            onClick={() => void (draft ? save() : review())}
          >
            {draft
              ? template
                ? 'Confirm and publish template'
                : 'Confirm and create character'
              : 'Review starting sheet'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
