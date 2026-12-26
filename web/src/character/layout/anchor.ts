import type { DrawingObject, Stroke } from "../../shared/contracts.js";
import { getDrawingBounds, transformedPoint } from "../../canvas/DrawingGeometry.js";
import type { MotifRelation } from "../motifs/types.js";

export interface Rect { x: number; y: number; w: number; h: number }

export interface AnchorResult { x: number; y: number; zone: Rect }

export interface DisplayPoint { x: number; y: number }

const MIN_ANCHOR = 0.04;
const MAX_ANCHOR = 0.96;
const BAND = 0.12;

function clampAnchor(value: number): number {
  return Math.min(MAX_ANCHOR, Math.max(MIN_ANCHOR, value));
}

function clampRect(rect: Rect): Rect {
  const x = Math.min(1, Math.max(0, rect.x));
  const y = Math.min(1, Math.max(0, rect.y));
  return { x, y, w: Math.min(1 - x, Math.max(0, rect.w)), h: Math.min(1 - y, Math.max(0, rect.h)) };
}

/** Display-space points for the visible strokes of one drawing, with its transform applied. */
export function displayStrokes(drawing: DrawingObject, strokes: readonly Stroke[]): DisplayPoint[][] {
  return strokes
    .filter((stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible")
    .map((stroke) => stroke.points.map((point) => transformedPoint(point, drawing.transform)));
}

/** Same geometry as CanvasRenderer: the player's visible drawing bounds in display space. */
export function displayBounds(drawing: DrawingObject, strokes: readonly Stroke[]): Rect {
  const bounds = getDrawingBounds(drawing, strokes);
  return { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
}

function isDegenerate(bounds: Rect): boolean {
  return !(bounds.w > 0) || !(bounds.h > 0) || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.y);
}

/** Rasterizes the bounds into an 8x8 occupancy grid and finds the largest empty rectangle center. */
function insideAnchor(bounds: Rect, strokes: readonly DisplayPoint[][]): { x: number; y: number; zone: Rect } {
  const cells = 8;
  const grid: boolean[][] = Array.from({ length: cells }, () => Array.from({ length: cells }, () => false));
  for (const stroke of strokes) {
    for (const point of stroke) {
      const cx = Math.min(cells - 1, Math.max(0, Math.floor(((point.x - bounds.x) / bounds.w) * cells)));
      const cy = Math.min(cells - 1, Math.max(0, Math.floor(((point.y - bounds.y) / bounds.h) * cells)));
      grid[cy]![cx] = true;
    }
  }
  let best = { area: -1, cx: cells / 2 - 0.5, cy: cells / 2 - 0.5 };
  // Largest all-empty square block (brute force on an 8x8 grid is trivial).
  for (let top = 0; top < cells; top += 1) {
    for (let left = 0; left < cells; left += 1) {
      if (grid[top]![left]) continue;
      for (let size = 1; left + size <= cells && top + size <= cells; size += 1) {
        let empty = true;
        for (let row = top; row < top + size && empty; row += 1) {
          for (let col = left; col < left + size; col += 1) {
            if (grid[row]![col]) { empty = false; break; }
          }
        }
        if (!empty) break;
        const area = size * size;
        const centerDistance = Math.hypot(left + (size - 1) / 2 - (cells - 1) / 2, top + (size - 1) / 2 - (cells - 1) / 2);
        const bestDistance = Math.hypot(best.cx - (cells - 1) / 2, best.cy - (cells - 1) / 2);
        if (area > best.area || (area === best.area && centerDistance < bestDistance)) {
          best = { area, cx: left + (size - 1) / 2, cy: top + (size - 1) / 2 };
        }
      }
    }
  }
  return {
    x: clampAnchor(bounds.x + ((best.cx + 0.5) / cells) * bounds.w),
    y: clampAnchor(bounds.y + ((best.cy + 0.5) / cells) * bounds.h),
    zone: { ...bounds },
  };
}

/** Highest point (smallest y) inside the top third of the bounds. */
function onAnchor(bounds: Rect, strokes: readonly DisplayPoint[][]): { x: number; y: number; zone: Rect } {
  const top = bounds.y;
  const limit = bounds.y + bounds.h / 3;
  let best: DisplayPoint | null = null;
  for (const stroke of strokes) {
    for (const point of stroke) {
      if (point.y < top - 0.05 || point.y > limit) continue;
      if (!best || point.y < best.y || (point.y === best.y && point.x < best.x)) best = point;
    }
  }
  const x = best ? clampAnchor(best.x) : clampAnchor(bounds.x + bounds.w / 2);
  const y = best ? clampAnchor(best.y) : clampAnchor(bounds.y);
  return { x, y, zone: { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h / 3 } };
}

/**
 * Pure geometric anchor for a motif relation. Uses display-space coordinates only and never mutates
 * the drawing. Degenerate bounds fall back to the safe center zone of the canvas.
 */
export function computeAnchor(bounds: Rect, strokes: readonly DisplayPoint[][], relation: MotifRelation): AnchorResult {
  if (isDegenerate(bounds)) {
    return { x: 0.5, y: 0.5, zone: { x: 0.35, y: 0.35, w: 0.3, h: 0.3 } };
  }
  const centerX = bounds.x + bounds.w / 2;
  const centerY = bounds.y + bounds.h / 2;
  switch (relation) {
    case "above":
      return { x: clampAnchor(centerX), y: clampAnchor(bounds.y), zone: clampRect({ x: bounds.x, y: bounds.y - BAND, w: bounds.w, h: BAND }) };
    case "below":
      return { x: clampAnchor(centerX), y: clampAnchor(bounds.y + bounds.h), zone: clampRect({ x: bounds.x, y: bounds.y + bounds.h, w: bounds.w, h: BAND }) };
    case "left":
      return { x: clampAnchor(bounds.x), y: clampAnchor(centerY), zone: clampRect({ x: bounds.x - BAND, y: bounds.y, w: BAND, h: bounds.h }) };
    case "right":
      return { x: clampAnchor(bounds.x + bounds.w), y: clampAnchor(centerY), zone: clampRect({ x: bounds.x + bounds.w, y: bounds.y, w: BAND, h: bounds.h }) };
    case "inside":
      return insideAnchor(bounds, strokes);
    case "on":
      return onAnchor(bounds, strokes);
    default:
      return { x: 0.5, y: 0.5, zone: { x: 0.35, y: 0.35, w: 0.3, h: 0.3 } };
  }
}
