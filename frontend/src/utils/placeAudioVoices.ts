import type { HeardVoice } from '@/types/ambientVoice';

/** Preserve each device's media element as the audible set changes order or size. */
export function placeVoices(previous: (HeardVoice | undefined)[], heard: HeardVoice[]) {
  const next = previous.map(old => heard.find(voice => voice.mediaUrl === old?.mediaUrl));
  for (const voice of heard) {
    if (next.includes(voice)) continue;
    const free = next.indexOf(undefined);
    if (free >= 0) next[free] = voice;
  }
  return next;
}
