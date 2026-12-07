/**
 * AtmospherePlayer
 * Ambient Audio
 *
 * Invisible component — manages a hidden HTML5 <audio> element for ambient music.
 * Mounts once at the CampaignPage level so audio persists regardless of panel open state.
 *
 * Responsibilities:
 * - Listen for atmosphere.audio.updated WebSocket events and update CampaignContext
 * - Listen for atmosphere.effect.updated WebSocket events and update CampaignContext
 * - Watch activeAtmosphereAudio context state and drive the Audio element (crossfade)
 * - Handle browser autoplay restrictions via one-time click unlock
 */

import { useEffect, useRef } from 'react';
import { useAtmosphereMute } from '@/hooks/useAtmosphereMute';
import { useCampaign } from '@/contexts/CampaignContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { currentVibeTrack, trackEndTarget } from '@/utils/ambientFallback';
import type { AtmosphereAudioUpdatedBroadcast, AtmosphereEffectUpdatedBroadcast } from '@/types';

import { useAmbientMix } from './AmbientMix';
import { alignPlayback, fadeTo, unloadAudio, tryPlay } from './nativeAudio';

export default function AtmospherePlayer() {
  const { campaign, userRole, currentVibe, activeAtmosphereAudio, updateAtmosphereAudio, updateAtmosphereEffect } = useCampaign();
  const { socket } = useWebSocket();
  const mix = useAmbientMix();
  const master = mix?.master ?? 1, clockOffset = mix?.clockOffset;
  const muted = useAtmosphereMute();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // What the 'ended' listener needs, read at the moment the track finishes.
  const endStateRef = useRef<{ isGM: boolean; vibeTrackId: string | null; volume: number; revision?: string }>({
    isGM: false,
    vibeTrackId: null,
    volume: 0.5,
  });
  useEffect(() => {
    endStateRef.current = {
      isGM: userRole === 'GM',
      vibeTrackId: currentVibeTrack(campaign?.vibeSettings, currentVibe),
      revision: activeAtmosphereAudio?.revision,
      volume: activeAtmosphereAudio?.volume ?? 0.5,
    };
  }, [userRole, campaign?.vibeSettings, currentVibe, activeAtmosphereAudio?.volume, activeAtmosphereAudio?.revision]);

  // ============================================
  // Initialize audio element once
  // ============================================

  useEffect(() => {
    const audio = new Audio();
    audio.loop = true;
    audio.volume = 0;
    audioRef.current = audio;

    return () => unloadAudio(audio);
  }, []);

  // ============================================
  // Muting keeps the playback clock and the table’s volume intact.
  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  // A finished one-shot falls back to the vibe's track
  // ============================================
  //
  // Natural completion can arrive before the server's next expiry check.
  // Use the playback revision so a late message cannot replace a newer selection.

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !socket) return;
    const onEnded = () => {
      const { isGM, vibeTrackId, volume, revision } = endStateRef.current;
      const target = trackEndTarget(isGM, vibeTrackId);
      if (target) {
        socket.emitAtmosphereAudioSet({ assetId: target.assetId, volume, loop: true, ...(revision ? {revision} : {}) });
      }
    };
    audio.addEventListener('ended', onEnded);
    return () => audio.removeEventListener('ended', onEnded);
  }, [socket]);

  // ============================================
  // Autoplay unlock helper
  // ============================================

  // ============================================
  // WebSocket: atmosphere.audio.updated
  // ============================================

  useEffect(() => {
    if (!socket) return;

    const handleAudioUpdated = (data: AtmosphereAudioUpdatedBroadcast) => {
      if (data.assetId && data.audioUrl) {
        updateAtmosphereAudio({
          assetId: data.assetId,
          audioUrl: data.audioUrl,
          volume: data.volume,
          loop: data.loop, revision: data.revision, positionMs: data.positionMs, startedAt: data.startedAt, paused: data.paused,
        });
      } else {
        updateAtmosphereAudio(null);
      }
    };

    socket.onAtmosphereAudioUpdated(handleAudioUpdated);
    return () => socket.off('atmosphere.audio.updated', handleAudioUpdated);
  }, [socket, updateAtmosphereAudio]);

  // ============================================
  // WebSocket: atmosphere.effect.updated
  // ============================================

  useEffect(() => {
    if (!socket) return;

    const handleEffectUpdated = (data: AtmosphereEffectUpdatedBroadcast) => {
      updateAtmosphereEffect(data.effect);
    };

    socket.onAtmosphereEffectUpdated(handleEffectUpdated);
    return () => socket.off('atmosphere.effect.updated', handleEffectUpdated);
  }, [socket, updateAtmosphereEffect]);

  // ============================================
  // Drive the Audio element from context state
  // ============================================

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const turn = new AbortController();
    const signal = turn.signal;

    if (!activeAtmosphereAudio || activeAtmosphereAudio.paused) {
      // Stop — fade out then clear src
      fadeTo(audio, 0, () => {
        if (signal.aborted) return;
        unloadAudio(audio);
      }, signal);
      return () => turn.abort();
    }

    const { audioUrl, volume, loop } = activeAtmosphereAudio;
    audio.loop = loop;
    const { startedAt, positionMs = 0 } = activeAtmosphereAudio;
    let lastCheck = -Infinity;
    const align = () => {
      if (typeof startedAt !== 'number' || audio.getAttribute?.('src') !== audioUrl) return;
      const now = clockOffset === undefined ? Date.now() : clockOffset + performance.now();
      alignPlayback(audio, now - startedAt + positionMs);
      lastCheck = performance.now();
    };
    audio.addEventListener('loadedmetadata', align, { signal });
    audio.addEventListener('playing', align, { signal });
    audio.addEventListener('timeupdate', () => { if (performance.now() - lastCheck > 10000) align(); }, { signal });

    // Normalize URL for comparison (relative path vs window.origin + path)
    const normalizedNew = audioUrl.startsWith('http')
      ? audioUrl
      : window.location.origin + audioUrl;

    if (audio.src === normalizedNew) {
      // A track whose first play was blocked still needs a gesture after a volume change.
      if (audio.paused && !audio.ended) tryPlay(audio, signal);
      // Same track — just update volume
      fadeTo(audio, volume * master, () => {}, signal);
    } else {
      // New track — fade out current, swap, fade in
      fadeTo(audio, 0, () => {
        if (signal.aborted) return;
        audio.pause();
        audio.src = audioUrl;
        audio.load();
        audio.volume = 0;
        tryPlay(audio, signal);
        fadeTo(audio, volume * master, () => {}, signal);
      }, signal);
    }
    return () => turn.abort();
  }, [activeAtmosphereAudio, master, clockOffset]);

  // Invisible — no DOM output
  return null;
}
