import SavedSoundscapes from './SavedSoundscapes';
import Soundboard from './Soundboard';
import { useCampaign } from '@/contexts/CampaignContext';
import { useRef, useState } from 'react';
import MapSoundCheck from './MapSoundCheck';
import type { Asset } from '@/types';
import type { AmbientAction, AmbientVoice } from '@/types/ambientVoice';
import { useAtmosphereMute } from '@/hooks/useAtmosphereMute';
import { apiErrorMessage } from '@/utils/errors';
import { useAmbientMix } from './AmbientMix';

const selectStyle = 'min-h-9 rounded border border-moss-green/30 bg-parchment px-2 text-sm';
const button = 'min-h-9 rounded border border-moss-green/30 px-3 text-sm hover:bg-moss-green/10 disabled:opacity-50';

function Channel({ slot, voice, assets }: { slot: number; voice?: AmbientVoice; assets: Asset[] }) {
  const mix = useAmbientMix();
  const muted = useAtmosphereMute();
  const [selection, choose] = useState('');
  const [preview, setPreview] = useState(false);
  const previewAudio = useRef<HTMLAudioElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = selection || voice?.assetId || '';
  async function change(action: AmbientAction) {
    if (!mix || busy) return;
    setBusy(true); setError('');
    if (action.action === 'play' || action.action === 'remove') { previewAudio.current?.pause(); setPreview(false); }
    try {
      await mix.change(slot, voice?.revision ?? null, action);
      if (action.action === 'play' || action.action === 'remove') { choose(''); setPreview(false); }
    } catch (err) { setError(apiErrorMessage(err) || 'The layer could not be changed.'); }
    finally { setBusy(false); }
  }
  return <fieldset disabled={busy} className="space-y-2 rounded-lg border border-moss-green/20 p-3">
    <legend className="px-1 font-medium">Ambience {slot}</legend>
    <div className="flex items-center gap-2">
      <select className={selectStyle + ' min-w-0 flex-1'} aria-label={`Track for ambience ${slot}`} value={selected}
        onChange={e => { choose(e.target.value); setPreview(false); }}>
        <option value="">Choose audio</option>{assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
      <button className={button} type="button" disabled={!selected} aria-pressed={preview} onClick={() => {
        const audio = previewAudio.current;
        if (!audio) return;
        if (preview) audio.pause();
        else { audio.currentTime = 0; void audio.play().catch(() => setError('Preview could not play. Check the audio file or use the player controls.')); }
        setPreview(!preview);
      }}>Preview</button>
    </div>
    {selected && <audio ref={previewAudio} key={selected} controls hidden={!preview} preload="none" muted={muted} src={'/api/assets/audio/' + selected} className="w-full" />}
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} type="button" disabled={!selected} onClick={() => void change(
        voice && !voice.mediaUrl && selected === voice.assetId ? { action: 'resume' } : { action: 'play', assetId: selected }
      )}>{voice?.mediaUrl && selected === voice.assetId ? 'Restart' : 'Play'}</button>
      {voice && <>
        <button className={button} type="button" disabled={!voice.mediaUrl} onClick={() => void change({ action: 'pause' })}>Pause</button>
        <button className={button} type="button" onClick={() => void change({ action: 'stop' })}>Stop</button>
        <button className={button} type="button" onClick={() => void change({ action: 'remove' })}>Remove</button>
      </>}
    </div>
    {voice && <>
      <p className="text-xs text-warm-gray">{voice.mediaUrl ? 'Playing' : voice.positionMs > 0 ? 'Paused' : 'Stopped'}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label>Volume <select className={selectStyle} value={voice.volume} onChange={e => void change({ action: 'settings', volume: Number(e.target.value) })}>
          {Array.from({length: 11}, (_, n) => <option key={n} value={n / 10}>{n * 10}%</option>)}
        </select></label>
        <label>Fade <select className={selectStyle} value={voice.fadeMs} onChange={e => void change({ action: 'settings', fadeMs: Number(e.target.value) })}>
          {[0, 500, 1500, 3000, 5000].map(ms => <option key={ms} value={ms}>{ms / 1000} s</option>)}
        </select></label>
        <label><input type="checkbox" checked={voice.loop} onChange={e => void change({ action: 'settings', loop: e.target.checked })} /> Loop</label>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
  </fieldset>;
}

export default function AmbientMixer({ assets }: { assets: Asset[] }) {
  const { campaign, currentMap, userRole } = useCampaign();
  const mix = useAmbientMix();
  const [masterError, showMasterError] = useState('');
  const [adding, setAdding] = useState(false);
  if (!mix) return null;
  const free = [1, 2, 3, 4].find(slot => !mix.voices.some(v => v.slot === slot));
  return <section className="space-y-3" aria-label="Ambient layers">
    <label className="flex items-center justify-between text-sm font-medium">Table master volume
      <select className={selectStyle} value={mix.master} onChange={e => {
        showMasterError('');
        void mix.setMaster(Number(e.target.value)).catch(err => showMasterError(apiErrorMessage(err) || 'The master level could not be changed.'));
      }}>{Array.from({length: 11}, (_, n) => <option key={n} value={n / 10}>{n * 10}%</option>)}</select>
    </label>
    {masterError && <p role="alert">{masterError}</p>}
    <h3 className="text-sm font-semibold uppercase text-brand-ink">Ambient layers</h3>
    {mix.voices.map(v => <Channel key={v.slot} slot={v.slot} voice={v} assets={assets} />)}
    {free && adding && <Channel key={free} slot={free} assets={assets} />}
    {free && <button type="button" className={button} onClick={() => setAdding(!adding)}>{adding ? 'Close empty layer' : 'Add ambient layer'}</button>}
    {campaign && userRole === 'GM' && currentMap?.id === campaign.currentMapId && currentMap && <SavedSoundscapes campaignId={campaign.id} mapId={currentMap.id} assets={assets} />}
    <MapSoundCheck assets={assets} />
    {campaign && userRole === 'GM' && <Soundboard campaignId={campaign.id} assets={assets} />}
  </section>;
}
