export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface PlaceTooltipOptions {
  containerWidth: number;
  containerHeight: number;
  tipWidth: number;
  tipHeight: number;
  /** Cursor or focus point, in container coordinates. */
  point?: Point;
  /** Bounding box of the hovered unit, in container coordinates. */
  shape?: Box;
  gap?: number;
  pad?: number;
}

export type TooltipSide = "right" | "left" | "bottom" | "top";

export interface TooltipPlacement {
  left: number;
  top: number;
  side: TooltipSide;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Place a tooltip beside a hovered/tapped map unit.
 *
 * Prefers the right of the cursor (or the shape), then left, then below, then
 * above. The box is clamped so it stays inside the container. When both a
 * cursor point and a shape are given, the tooltip is kept off the shape as
 * well as off the cursor.
 */
export function placeTooltip(opts: PlaceTooltipOptions): TooltipPlacement {
  const gap = opts.gap ?? 12;
  const pad = opts.pad ?? 8;
  const { containerWidth, containerHeight, tipWidth, tipHeight } = opts;
  const { point, shape } = opts;

  const rightEdge = Math.max(
    point?.x ?? Number.NEGATIVE_INFINITY,
    shape ? shape.x + shape.width : Number.NEGATIVE_INFINITY
  );
  const leftEdge = Math.min(
    point?.x ?? Number.POSITIVE_INFINITY,
    shape ? shape.x : Number.POSITIVE_INFINITY
  );
  const midX = shape
    ? shape.x + shape.width / 2
    : (point?.x ?? containerWidth / 2);
  const midY = shape
    ? shape.y + shape.height / 2
    : (point?.y ?? containerHeight / 2);
  const topEdge = shape ? shape.y : (point?.y ?? midY);
  const bottomEdge = shape ? shape.y + shape.height : (point?.y ?? midY);

  const safeRight = Number.isFinite(rightEdge) ? rightEdge : midX;
  const safeLeft = Number.isFinite(leftEdge) ? leftEdge : midX;

  const clampBox = (left: number, top: number) => ({
    left: clamp(left, pad, containerWidth - tipWidth - pad),
    top: clamp(top, pad, containerHeight - tipHeight - pad),
  });

  // Sit slightly above the cursor so the pointer is not covered.
  const alignedTop = (anchorY: number) => anchorY - tipHeight * 0.3;

  const fitsRight = safeRight + gap + tipWidth <= containerWidth - pad;
  const fitsLeft = safeLeft - gap - tipWidth >= pad;
  const fitsBelow = bottomEdge + gap + tipHeight <= containerHeight - pad;
  const fitsAbove = topEdge - gap - tipHeight >= pad;

  if (fitsRight) {
    return { ...clampBox(safeRight + gap, alignedTop(point?.y ?? midY)), side: "right" };
  }
  if (fitsLeft) {
    return { ...clampBox(safeLeft - gap - tipWidth, alignedTop(point?.y ?? midY)), side: "left" };
  }
  if (fitsBelow) {
    return { ...clampBox(midX - tipWidth / 2, bottomEdge + gap), side: "bottom" };
  }
  if (fitsAbove) {
    return { ...clampBox(midX - tipWidth / 2, topEdge - gap - tipHeight), side: "top" };
  }

  const roomRight = containerWidth - pad - safeRight;
  const roomLeft = safeLeft - pad;
  if (roomRight >= roomLeft) {
    return { ...clampBox(safeRight + gap, alignedTop(midY)), side: "right" };
  }
  return { ...clampBox(safeLeft - gap - tipWidth, alignedTop(midY)), side: "left" };
}
