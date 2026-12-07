import { useEffect, useRef } from 'react';
import { useAtmosphereMute } from '@/hooks/useAtmosphereMute';
import type { AmbientVoice } from '@/types/ambientVoice';
import { alignPlayback, fadeTo, tryPlay, unloadAudio } from './nativeAudio';

type PlaybackVoice = Pick<AmbientVoice, 'mediaUrl' | 'volume' | 'startedAt' | 'positionMs' | 'loop' | 'fadeMs'>;
export function AmbientPlayback<T extends PlaybackVoice>({ voice, offset, master, ended }: {
  voice?: T; offset: number; master: number; ended: (voice: T) => void;
}) {
  const element = useRef<HTMLAudioElement | null>(null);
  const lastFade = useRef(500);
  const muted = useAtmosphereMute();
  useEffect(() => {
    if (element.current) element.current.muted = muted;
  }, [muted]);
  useEffect(() => () => { if (element.current) unloadAudio(element.current); }, []);
  useEffect(() => {
    const turn = new AbortController(), signal = turn.signal;
    if (!voice?.mediaUrl || voice.startedAt === null) {
      const audio = element.current;
      if (audio?.getAttribute('src')) fadeTo(audio, 0, () => unloadAudio(audio), signal, lastFade.current);
      return () => turn.abort();
    }
    const audio = element.current ?? new Audio();
    element.current = audio;
    audio.muted = muted;
    audio.loop = voice.loop;
    lastFade.current = voice.fadeMs;
    const startedAt = voice.startedAt;
    let lastCheck = -Infinity;
    function align() {
      if (audio.getAttribute('src') !== voice!.mediaUrl) return;
      alignPlayback(audio, performance.now() + offset - startedAt + voice!.positionMs);
      lastCheck = performance.now();
    }
    function start() {
      align();
      if (!audio.loop && audio.duration > 0 && audio.currentTime >= audio.duration) { ended(voice!); return; }
      if (audio.paused) tryPlay(audio, signal);
    }
    audio.addEventListener('loadedmetadata', start, { signal });
    audio.addEventListener('playing', align, { signal });
    audio.addEventListener('ended', () => { if (audio.getAttribute('src') === voice.mediaUrl) ended(voice); }, { signal });
    audio.addEventListener('timeupdate', () => { if (performance.now() - lastCheck > 10000) align(); }, { signal });
    const mediaUrl = voice.mediaUrl;
    function apply() {
      if (audio.getAttribute('src') !== mediaUrl) {
        audio.pause();
        audio.src = mediaUrl;
        audio.volume = 0;
        audio.load();
      } else if (audio.readyState >= 1 && audio.paused) start();
      fadeTo(audio, voice!.volume * master, () => {}, signal, voice!.fadeMs);
    }
    if (audio.getAttribute('src') && audio.getAttribute('src') !== mediaUrl)
      fadeTo(audio, 0, apply, signal, voice.fadeMs);
    else apply();
    return () => turn.abort();
  }, [voice, offset, master, ended, muted]);
  return null;
}
