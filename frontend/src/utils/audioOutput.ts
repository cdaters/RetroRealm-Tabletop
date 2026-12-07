import { optionalStorage } from './optionalStorage';

type OutputDevices = MediaDevices & { selectAudioOutput?: () => Promise<MediaDeviceInfo> };
const storageKey = 'retrorealm.atmosphere.output';
const active = new Set<HTMLMediaElement>();
let output = optionalStorage.getItem(storageKey) ?? '';

export function usesSpeakerPicker() {
  return typeof (navigator.mediaDevices as OutputDevices | undefined)?.selectAudioOutput === 'function'
    && typeof HTMLMediaElement.prototype.setSinkId === 'function';
}

export function connectOutput(audio: HTMLMediaElement) {
  active.add(audio);
  if (output && typeof audio.setSinkId === 'function' && audio.sinkId !== output) {
    void audio.setSinkId(output).catch(() => { /* The browser keeps its available output. */ });
  }
}
export function disconnectOutput(audio: HTMLMediaElement) { active.delete(audio); }

export async function chooseOutput(systemDefault: boolean) {
  const devices = navigator.mediaDevices as OutputDevices | undefined;
  if (!usesSpeakerPicker() || !devices?.selectAudioOutput) throw new Error('Use the system sound settings.');
  const device = systemDefault ? null : await devices.selectAudioOutput();
  const id = device?.deviceId ?? '';
  const previous = output;
  const changed = await Promise.allSettled([...active].map(audio => audio.setSinkId(id)));
  if (changed.some(result => result.status === 'rejected')) {
    await Promise.allSettled([...active].map(audio => audio.setSinkId(previous)));
    throw new Error('The browser could not use that speaker.');
  }
  output = id;
  optionalStorage.setItem(storageKey, id);
  return device?.label || 'System default';
}
