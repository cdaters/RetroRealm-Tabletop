import { stat } from 'node:fs/promises';
import { waveDurationMs } from './waveDuration';
import { storedFilePath } from './storedPath';

// When a decoder cannot establish a duration, even an abandoned one-shot must expire.
export const unknownTrackLimitMs = 6 * 60 * 60 * 1000;
const recordings = new Map<string, Promise<number | null>>();

async function measure(path: string) {
  const wave = await waveDurationMs(path);
  if (wave !== null) return wave;
  const { parseFile } = await import('music-metadata');
  const { format } = await parseFile(path, { duration: true, skipCovers: true, skipPostHeaders: true });
  return format.duration && Number.isFinite(format.duration) && format.duration > 0
    ? Math.ceil(format.duration * 1000) : null;
}

export async function recordingDuration(filePath: string): Promise<number | null> {
  const path = storedFilePath(filePath);
  const file = await stat(path).catch(() => null);
  if (!file?.isFile()) return null;
  const key = JSON.stringify([path, file.size, file.mtimeMs]);
  let pending = recordings.get(key);
  if (!pending) {
    if (recordings.size >= 128) recordings.delete(recordings.keys().next().value!);
    pending = measure(path).catch(() => null);
    recordings.set(key, pending);
  }
  return pending;
}

export async function playbackDeadline(filePath: string, loop: boolean, startedAt: Date | null, positionMs: number) {
  if (loop || !startedAt) return null;
  const duration = await recordingDuration(filePath) ?? unknownTrackLimitMs;
  return new Date(startedAt.getTime() + Math.max(0, duration - positionMs));
}
