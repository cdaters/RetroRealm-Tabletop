import { useSyncExternalStore } from 'react';
import { optionalStorage } from '@/utils/optionalStorage';

const key = 'retrorealm.atmosphere.muted';
let muted = optionalStorage.getItem(key) === 'true';
const listeners = new Set<() => void>();

function remember(next: boolean) {
  if (muted === next) return;
  muted = next;
  for (const listener of listeners) listener();
}

function storedElsewhere(event: StorageEvent) {
  if (event.key === key || event.key === null) remember(optionalStorage.getItem(key) === 'true');
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    const saved = optionalStorage.getItem(key);
    if (saved !== null) remember(saved === 'true');
    window.addEventListener('storage', storedElsewhere);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', storedElsewhere);
  };
}

export function useAtmosphereMute() {
  return useSyncExternalStore(subscribe, () => muted, () => false);
}

export function toggleAtmosphereMute() {
  optionalStorage.setItem(key, String(!muted));
  remember(!muted);
}
