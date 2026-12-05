import { squaresFor } from './aoeGeometry';

// An equal-radius light has to fit both radii in the server's LightSourceSchema.
export const MIN_RADIUS = 0.5;
export const MAX_RADIUS = 100;

// Core rules pp. 34, 64, 84–85. Close is the range to cast Light on an
// object. The light from the object reaches Near, like a torch.
export const SHADOWDARK_LIGHT_PRESETS = [
  { name: 'Torch', feet: 30, detail: 'Near · 1 real-time hour' },
  { name: 'Lantern', feet: 60, detail: 'Double Near · 1 real-time hour per oil flask' },
  { name: 'Light spell', feet: 30, detail: 'Near illumination · cast at Close · 1 real-time hour' },
] as const;

export function validLightRadius(radius: number): boolean {
  return Number.isFinite(radius) && radius >= MIN_RADIUS && radius <= MAX_RADIUS;
}

export function presetRadius(feet: number, feetPerSquare: number): number | null {
  const radius = squaresFor(feet, feetPerSquare);
  return validLightRadius(radius) ? radius : null;
}
