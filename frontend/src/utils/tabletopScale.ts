export interface DisplayCalibration {
  name: string;
  devicePixelsPerMm: number;
  squareMm: number;
}

export interface DisplayViewport {
  width: number;
  height: number;
  pixelRatio: number;
}

export function validCalibration(value: unknown): value is DisplayCalibration {
  if (!value || typeof value !== 'object') return false;
  const profile = value as Partial<DisplayCalibration>;
  return typeof profile.name === 'string' && profile.name.trim().length > 0
    && typeof profile.devicePixelsPerMm === 'number' && Number.isFinite(profile.devicePixelsPerMm) && profile.devicePixelsPerMm > 0
    && typeof profile.squareMm === 'number' && Number.isFinite(profile.squareMm) && profile.squareMm > 0;
}

export function measureDisplay(name: string, measuredMm: number, referenceCssPixels: number, pixelRatio: number, squareMm: number) {
  const profile = {name: name.trim(), devicePixelsPerMm: referenceCssPixels * pixelRatio / measuredMm, squareMm};
  return measuredMm > 0 && referenceCssPixels > 0 && pixelRatio > 0 && validCalibration(profile) ? profile : null;
}

/** Camera centers are map grid coordinates. One world unit is one map square. */
export function calibratedView(centerX: number, centerY: number, viewport: DisplayViewport, profile: DisplayCalibration) {
  const cssPixelsPerSquare = profile.squareMm * profile.devicePixelsPerMm / viewport.pixelRatio;
  const width = viewport.width / cssPixelsPerSquare;
  const height = viewport.height / cssPixelsPerSquare;
  return [centerX - width / 2, centerY - height / 2, width, height].join(' ');
}
