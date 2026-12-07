import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { Token } from '@/types';
import type { LightManagementCommand, LightSource, ManagedLight } from '@/types/walls';
import { randomId } from '@/utils/uuid';
import { tokenDisplayName } from '@/utils/tokenDisplayName';
import { burnTimeLeft, isManagedLight, lightStatus } from './managedLighting';
import { presetRadius, SHADOWDARK_LIGHT_PRESETS, validLightRadius } from './shadowdarkLighting';

export type LightFocus = { tokenId: string; mapId: string };
type Setup = { kind: 'new'; tokenId: string } | { kind: 'adopt' | 'edit'; source: LightSource };
type ControlsProps = {
  campaignId?: string;
  lights: LightSource[];
  tokens: Token[];
  focus: LightFocus | null;
  shadowdarkScale?: number;
  defaults: Pick<LightSource, 'brightRadius' | 'dimRadius' | 'color'>;
  onCommand: (command: LightManagementCommand) => Promise<void>;
};

const button = 'rounded border border-ink-muted/30 bg-surface px-2 py-1 text-xs text-ink hover:bg-surface-dark focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50';
const input = 'w-full min-w-0 rounded border border-ink-muted/30 bg-surface px-2 py-1 text-xs text-ink';
const field = 'grid gap-0.5 text-xs text-ink-secondary';

function holderOptions(tokens: Token[], fixed = true): ReactNode {
  return <>
    <option value="">{fixed ? 'Fixed on map' : 'Choose a token'}</option>
    {tokens.map((token) => <option key={token.id} value={token.id}>{tokenDisplayName(token)}</option>)}
  </>;
}

function countdown(remaining: number): string {
  const seconds = Math.ceil(remaining / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function LightSetup({
  setup, tokens, shadowdarkScale, defaults, pending, roundBased, onSave, onCancel,
}: Pick<ControlsProps, 'tokens' | 'shadowdarkScale' | 'defaults'> & {
  setup: Setup;
  roundBased?: boolean;
  pending: boolean;
  onSave: (command: LightManagementCommand) => void;
  onCancel: () => void;
}) {
  const source = 'source' in setup ? setup.source : undefined;
  const managed = source && isManagedLight(source) ? source : undefined;
  const [lightId] = useState(() => source?.id ?? randomId());
  const [tokenId, setTokenId] = useState(setup.kind === 'new' ? setup.tokenId : managed?.management.tokenId ?? '');
  const [name, setName] = useState(managed?.management.name ?? '');
  const [bright, setBright] = useState(String(source?.brightRadius ?? (shadowdarkScale !== undefined ? defaults.dimRadius : defaults.brightRadius)));
  const [dim, setDim] = useState(String(source?.dimRadius ?? defaults.dimRadius));
  const [color, setColor] = useState(source?.color ?? defaults.color);
  const [timed, setTimed] = useState(false);
  const [minutes, setMinutes] = useState('60');
  const [reusable, setReusable] = useState(false);
  const durationMs = Math.round(Number(minutes) * 60_000);
  const editing = setup.kind === 'edit';
  const adopting = setup.kind === 'adopt';
  const singleRadius = shadowdarkScale !== undefined && Number(bright) === Number(dim);
  const validRadii = validLightRadius(Number(dim)) && Number(bright) >= 0 && Number(bright) <= Number(dim);
  const valid = name.trim().length > 0 && (adopting || validRadii)
    && (setup.kind !== 'new' || !!tokenId)
    && (!timed || (durationMs >= 1000 && durationMs <= 86_400_000));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || pending) return;
    const light: LightSource = {
      id: lightId, x: source?.x ?? 0, y: source?.y ?? 0,
      brightRadius: Number(bright), dimRadius: Number(dim), color,
      enabled: source?.enabled ?? true,
    };
    if (editing && managed) {
      onSave({ action: 'edit', lightId, revision: managed.management.revision, name, light });
      return;
    }
    const fuel = timed ? { durationMs, reusable } : undefined;
    if (adopting) onSave({ action: 'adopt', lightId, name, tokenId: tokenId || null, fuel });
    else onSave({ action: 'create', name, tokenId, light, fuel });
  };

  return <form onSubmit={submit} className="grid gap-2 rounded border border-ink-muted/30 p-2">
    {setup.kind === 'new' && shadowdarkScale !== undefined && (
      <div className="flex flex-wrap gap-1">
        {SHADOWDARK_LIGHT_PRESETS.map((preset) => {
          const radius = presetRadius(preset.feet, shadowdarkScale);
          return <button type="button" key={preset.name} disabled={pending || radius === null} title={preset.detail}
            className={button} onClick={() => {
              if (radius === null) return;
              setName(preset.name);
              setBright(String(radius));
              setDim(String(radius));
              setTimed(true);
              setMinutes('60');
              setReusable(preset.name === 'Lantern');
            }}>{preset.name}</button>;
        })}
      </div>
    )}
    <label className={field}>Source name
      <input autoFocus className={input} value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} />
    </label>
    {!editing && <label className={field}>Holder
      <select className={input} value={tokenId} required={!adopting} onChange={(event) => setTokenId(event.target.value)}>
        {holderOptions(tokens, adopting)}
      </select>
    </label>}
    {!adopting && <>
      <div className="flex gap-2">
        {!singleRadius && <label className={field}>Bright (squares)
          <input className={input} type="number" step="any" min={0} max={100} value={bright}
            onChange={(event) => setBright(event.target.value)} />
        </label>}
        <label className={field}>{singleRadius ? 'Radius (squares)' : 'Dim (squares)'}
          <input className={input} type="number" step="any" min={0.5} max={100} value={dim} onChange={(event) => {
            setDim(event.target.value);
            if (singleRadius) setBright(event.target.value);
          }} />
        </label>
        <label className={field}>Color <input type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label>
      </div>
      {shadowdarkScale !== undefined && <p className="text-xs text-ink-secondary">
        {Math.round(Number(dim) * shadowdarkScale * 100) / 100} ft radius
      </p>}
    </>}
    {!editing && <>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={timed}
        onChange={(event) => setTimed(event.target.checked)} /> Use a burn timer</label>
      {timed && <>
        {roundBased ? <p className={field}>Burn duration · 10 rounds</p> : <label className={field}>Burn duration (minutes)
          <input className={input} type="number" step="any" value={minutes} onChange={(event) => setMinutes(event.target.value)} />
        </label>}
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={reusable}
          onChange={(event) => setReusable(event.target.checked)} /> Save unused fuel when doused</label>
      </>}
    </>}
    <div className="flex gap-1">
      <button className={button} type="submit" disabled={!valid || pending}>{editing ? 'Save changes' : 'Save source'}</button>
      <button className={button} type="button" onClick={onCancel}>Cancel</button>
    </div>
  </form>;
}

function ManagedRow({ light, tokens, now, pending, shadowdark, choosingHolder, onChooseHolder, onCommand, onEdit }: {
  light: ManagedLight;
  tokens: Token[];
  now: number;
  pending: boolean;
  shadowdark: boolean;
  choosingHolder: boolean;
  onChooseHolder: (id: string | null) => void;
  onCommand: (command: LightManagementCommand) => void;
  onEdit: () => void;
}) {
  const labelId = useId();
  const [holder, setHolder] = useState('');
  const [mode, setMode] = useState<'independent' | 'shared' | 'fresh'>(shadowdark ? 'shared' : 'independent');
  const [confirm, setConfirm] = useState<'remove' | 'replace' | 'fresh' | null>(null);
  const { fuel, name, tokenId, revision } = light.management;
  const clock = light.clock;
  const remaining = burnTimeLeft(light, now);
  const paused = clock?.roundPaused ?? (clock?.deadline === null);
  const active = Boolean(clock && remaining > 0);
  const target = { lightId: light.id, revision, clockRevision: clock?.revision };
  const currentHolder = tokens.find((token) => token.id === tokenId);
  const hasOtherHolder = tokens.length > Number(Boolean(currentHolder));
  const radius = light.brightRadius === light.dimRadius ? `${light.dimRadius} sq` : `${light.brightRadius} / ${light.dimRadius} sq`;
  const label = tokenId ? 'Transfer' : 'Pick up';
  const fixed = `Fixed (${Math.round(light.x)}, ${Math.round(light.y)} px)`;
  const act = (label: string, command: LightManagementCommand) =>
    <button className={button} type="button" disabled={pending} onClick={() => onCommand(command)}>{label}</button>;

  return <li aria-labelledby={labelId} className="grid gap-1.5 rounded border border-ink-muted/30 p-2">
    <div className="flex flex-wrap items-baseline gap-x-2">
      <strong id={labelId} className="break-words text-xs">{name}</strong>
      {fuel && <span className="ml-auto text-xs tabular-nums" aria-label="Burn time remaining">{fuel.durationRounds === undefined ? countdown(remaining) : `${remaining} ${remaining === 1 ? 'round' : 'rounds'}`}</span>}
    </div>
    <p className="text-xs text-ink-secondary">
      {currentHolder ? tokenDisplayName(currentHolder) : fixed} · {radius} · {lightStatus(light, now)}
      {clock?.shared ? ' · Shared clock' : ''}
    </p>
    <div className="flex flex-wrap gap-1">
      {fuel && !active && !clock && remaining > 0 && <>
        {shadowdark && <select aria-label="Clock mode" className={input} value={mode}
          onChange={(event) => {
            const value = event.target.value;
            if (value === 'shared' || value === 'fresh' || value === 'independent') setMode(value);
          }}>
          <option value="shared">Use shared clock</option>
          <option value="fresh">Douse timed lights and start fresh</option>
          <option value="independent">Independent clock</option>
        </select>}
        <button className={button} type="button" disabled={pending} onClick={() => {
          if (mode === 'fresh') setConfirm('fresh');
          else onCommand({ ...target, action: 'ignite', mode });
        }}>{remaining < (fuel.durationRounds ?? fuel.durationMs) ? 'Relight' : 'Ignite'}</button>
      </>}
      {active && <>
        {act('Douse', { ...target, action: 'douse' })}
        {act(paused ? 'Resume clock' : 'Pause clock', { ...target, action: paused ? 'resume' : 'pause' })}
      </>}
      {(!fuel || active) && act(light.enabled ? (fuel ? 'Cover' : 'Disable') : (fuel ? 'Uncover' : 'Enable'),
        { ...target, action: 'emit', enabled: !light.enabled })}
      {fuel?.reusable && remaining === 0 && act('Refuel', { ...target, action: 'refuel' })}
      {fuel && <button className={button} type="button" disabled={pending} onClick={() => setConfirm('replace')}>Replace fuel</button>}
      {tokenId && act('Drop', { ...target, action: 'drop' })}
      {hasOtherHolder && <button className={button} type="button" disabled={pending}
        aria-expanded={choosingHolder} onClick={() => onChooseHolder(choosingHolder ? null : light.id)}>{label}…</button>}
      <button className={button} type="button" disabled={pending} onClick={onEdit}>Edit</button>
      <button className={button} type="button" disabled={pending} onClick={() => setConfirm('remove')}>Remove</button>
    </div>
    {choosingHolder && hasOtherHolder && <div className="flex gap-1">
      <select className={input} aria-label={`${label} ${name} to token`} value={holder} onChange={(event) => setHolder(event.target.value)}>
        {holderOptions(tokens.filter((token) => token.id !== tokenId), false)}
      </select>
      <button className={button} type="button" disabled={!holder || pending} onClick={() => {
        onCommand({ ...target, action: 'attach', tokenId: holder });
        setHolder('');
        onChooseHolder(null);
      }}>{label}</button>
    </div>}
    {confirm && <div role="group" aria-label="Confirm light action" className="grid gap-1 text-xs">
      <p>{confirm === 'fresh' ? 'Douse existing timed lights in this campaign and discard their remaining fuel?' :
        confirm === 'replace' ? 'Discard remaining fuel and load a fresh supply?' : 'Remove this source and its fuel?'}</p>
      <div className="flex gap-1">
        <button className={button} type="button" disabled={pending} onClick={() => {
          onCommand(confirm === 'fresh' ? { ...target, action: 'ignite', mode: 'fresh' } : { ...target, action: confirm });
          setConfirm(null);
        }}>Confirm</button>
        <button className={button} type="button" onClick={() => setConfirm(null)}>Cancel</button>
      </div>
    </div>}
  </li>;
}

export default function ManagedLightControls({ campaignId, lights, tokens, focus, shadowdarkScale, defaults, onCommand }: ControlsProps) {
  const roundPolicy = useQuery({
    queryKey: ['solo-round-lights', campaignId],
    queryFn: () => api.soloRoundLights(campaignId!),
    enabled: Boolean(campaignId && shadowdarkScale !== undefined),
    retry: false,
  });
  const [setup, setSetup] = useState<Setup | null>(null);
  useEffect(() => {
    if (focus) setSetup({ kind: 'new', tokenId: focus.tokenId });
  }, [focus]);
  const [pending, setPending] = useState(false);
  const [holderEditor, setHolderEditor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const running = lights.some((light) => isManagedLight(light) && light.clock?.deadline != null);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const run = async (command: LightManagementCommand) => {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await onCommand(command);
      setNow(Date.now());
      setSetup(null);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Could not save this light.');
    } finally {
      setPending(false);
    }
  };

  return <section aria-label="Manage Lights" className="grid max-w-[min(17rem,80vw)] gap-2 rounded bg-surface p-2 text-ink">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="text-xs font-semibold">Light sources</h3>
      {tokens.length > 0 && <button className={button} type="button" disabled={pending}
        onClick={() => setSetup({ kind: 'new', tokenId: focus?.tokenId ?? '' })}>Add carried light</button>}
    </div>
    {error && <p role="alert" className="break-words text-xs text-danger-ink">{error}</p>}
    {pending && <p role="status" className="text-xs text-ink-secondary">Saving light…</p>}
    {setup && <LightSetup key={setup.kind === 'new' ? setup.tokenId : setup.source.id} setup={setup} tokens={tokens}
      shadowdarkScale={shadowdarkScale} defaults={defaults} pending={pending} roundBased={roundPolicy.data?.enabled}
      onSave={(command) => { void run(command); }} onCancel={() => setSetup(null)} />}
    {lights.length === 0 && !setup && <p className="text-xs text-ink-secondary">Place a fixed light or add one to a token.</p>}
    <ul className="grid max-h-[min(18rem,42dvh)] gap-1 overflow-y-auto">
      {lights.map((light) => isManagedLight(light)
        ? <ManagedRow key={light.id} light={light} tokens={tokens} now={now} pending={pending}
          shadowdark={shadowdarkScale !== undefined} choosingHolder={holderEditor === light.id} onChooseHolder={setHolderEditor} onCommand={(command) => { void run(command); }}
          onEdit={() => setSetup({ kind: 'edit', source: light })} />
        : <li key={light.id} className="flex items-center justify-between gap-1 rounded border border-ink-muted/30 p-1.5 text-xs">
          <span>Fixed · {light.dimRadius} sq · {light.enabled ? 'Enabled' : 'Disabled'}</span>
          <button className={button} type="button" disabled={pending} onClick={() => setSetup({ kind: 'adopt', source: light })}>Manage</button>
        </li>)}
    </ul>
  </section>;
}
