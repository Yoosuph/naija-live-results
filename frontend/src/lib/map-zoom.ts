export const MIN_MAP_ZOOM = 1;
export const MAX_MAP_ZOOM = 8;
export const KEYBOARD_ZOOM_STEP = 1.5;
export const KEYBOARD_PAN_STEP = 48;

export interface MapTransform {
  k: number;
  x: number;
  y: number;
}

export const DEFAULT_MAP_TRANSFORM: MapTransform = {
  k: 1,
  x: 0,
  y: 0,
};

export function clampZoom(k: number): number {
  if (!Number.isFinite(k)) return MIN_MAP_ZOOM;
  return Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM, k));
}

export function clampMapTransform(
  transform: MapTransform,
  width: number,
  height: number
): MapTransform {
  const k = clampZoom(transform.k);
  if (k <= MIN_MAP_ZOOM) {
    return { k: MIN_MAP_ZOOM, x: 0, y: 0 };
  }
  const minX = width * (1 - k);
  const minY = height * (1 - k);
  const x = Math.min(0, Math.max(minX, Number.isFinite(transform.x) ? transform.x : 0));
  const y = Math.min(0, Math.max(minY, Number.isFinite(transform.y) ? transform.y : 0));
  return { k, x, y };
}

export function zoomAtPoint(
  current: MapTransform,
  nextK: number,
  anchorX: number,
  anchorY: number,
  width: number,
  height: number
): MapTransform {
  const k = clampZoom(nextK);
  if (k <= MIN_MAP_ZOOM) {
    return { k: MIN_MAP_ZOOM, x: 0, y: 0 };
  }
  const mapX = (anchorX - current.x) / current.k;
  const mapY = (anchorY - current.y) / current.k;
  const x = anchorX - mapX * k;
  const y = anchorY - mapY * k;
  return clampMapTransform({ k, x, y }, width, height);
}

export function panMapBy(
  current: MapTransform,
  dx: number,
  dy: number,
  width: number,
  height: number
): MapTransform {
  return clampMapTransform(
    {
      k: current.k,
      x: current.x + dx,
      y: current.y + dy,
    },
    width,
    height
  );
}

export function formatMapTransform(transform: MapTransform): string {
  const x = Math.abs(transform.x) < 0.001 ? 0 : Number(transform.x.toFixed(2));
  const y = Math.abs(transform.y) < 0.001 ? 0 : Number(transform.y.toFixed(2));
  const k = Number(transform.k.toFixed(4));
  return `translate(${x}, ${y}) scale(${k})`;
}
