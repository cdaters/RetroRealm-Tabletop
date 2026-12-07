import { connectOutput, disconnectOutput } from '@/utils/audioOutput';

/**
 * Stop and empty the player. Setting `src` to an empty string makes the
 * browser try to play the page itself (Firefox logs "Invalid URI. Load of
 * media resource failed"); removing the attribute and loading again leaves
 * it with nothing.
 */
export function unloadAudio(audio: HTMLAudioElement): void {
  disconnectOutput(audio);
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
}

export function fadeTo(
  audio: HTMLAudioElement,
  targetVolume: number,
  onDone: () => void,
  signal?: AbortSignal,
  durationMs = 1500,
): void {
  const start = audio.volume;
  const delta = targetVolume - start;

  if (durationMs === 0 || Math.abs(delta) < 0.001) {
    audio.volume = targetVolume;
    onDone();
    return;
  }

  const startTime = performance.now();

  function step(now: number) {
    if (signal?.aborted) return;
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / durationMs, 1);
    // Ease-in-out for a more natural feel
    const eased = progress < 0.5
      ? 2 * progress * progress
      : -1 + (4 - 2 * progress) * progress;
    audio.volume = Math.max(0, Math.min(1, start + delta * eased));
    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      audio.volume = targetVolume;
      onDone();
    }
  }

  requestAnimationFrame(step);
}

export function tryPlay(audio: HTMLAudioElement, signal: AbortSignal) {
  connectOutput(audio);
  const play = () => {
    if (signal.aborted) return;
    void audio.play()?.catch((error: unknown) => {
      if (signal.aborted || !(error instanceof DOMException) || error.name !== 'NotAllowedError') return;
      document.addEventListener('click', play, { once: true, signal });
    });
  };
  play();
}


// Use the duration reported by the decoder. A loop may have crossed many
// boundaries while this device was asleep or waiting for a user gesture.
export function alignPlayback(audio: HTMLAudioElement, elapsedMs: number) {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  const seconds = Math.max(0, elapsedMs) / 1000;
  const phase = audio.loop ? seconds % audio.duration : Math.min(seconds, audio.duration);
  if (Math.abs(audio.currentTime - phase) > 0.75) audio.currentTime = phase;
}
