import type { DrawingObject, NormalizedPoint, Stroke } from "../shared/contracts.js";
import { CANVAS_CONFIG } from "./CanvasConfig.js";

export interface DrawingBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SelectionHandle {
  id: "nw" | "ne" | "sw" | "se";
  point: NormalizedPoint;
}

/** Display-space geometry for normalized strokes and drawing transforms; never mutates inputs. */
export function transformedPoint(
  point: NormalizedPoint,
  transform: DrawingObject["transform"],
): NormalizedPoint {
  return {
    x: transform.x + (point.x - 0.5) * transform.scale + 0.5,
    y: transform.y + (point.y - 0.5) * transform.scale + 0.5,
  };
}

export function getDrawingBounds(drawing: DrawingObject, strokes: readonly Stroke[]): DrawingBounds {
  if (drawing.visibility !== "visible") return { x: 0, y: 0, w: 0, h: 0 };
  const points = strokes.filter(
    (stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible",
  ).flatMap((stroke) => stroke.points);
  if (points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  const transformed = points.map((point) => transformedPoint(point, drawing.transform));
  const minX = Math.min(...transformed.map((point) => point.x));
  const minY = Math.min(...transformed.map((point) => point.y));
  const maxX = Math.max(...transformed.map((point) => point.x));
  const maxY = Math.max(...transformed.map((point) => point.y));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function getSelectionBounds(drawing: DrawingObject, strokes: readonly Stroke[]): DrawingBounds | null {
  const bounds = getDrawingBounds(drawing, strokes);
  if (bounds.w <= 0 && bounds.h <= 0) return null;
  const pad = CANVAS_CONFIG.handleHalfSizeNormalized;
  return { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 };
}

export function getSelectionHandles(drawing: DrawingObject, strokes: readonly Stroke[]): readonly SelectionHandle[] {
  const bounds = getSelectionBounds(drawing, strokes);
  if (!bounds) return [];
  const half = CANVAS_CONFIG.handleHalfSizeNormalized;
  return [
    { id: "nw", point: { x: bounds.x - half, y: bounds.y - half } },
    { id: "ne", point: { x: bounds.x + bounds.w + half, y: bounds.y - half } },
    { id: "sw", point: { x: bounds.x - half, y: bounds.y + bounds.h + half } },
    { id: "se", point: { x: bounds.x + bounds.w + half, y: bounds.y + bounds.h + half } },
  ];
}

function isInsideBounds(point: NormalizedPoint, bounds: DrawingBounds, padding: number): boolean {
  return point.x >= bounds.x - padding && point.x <= bounds.x + bounds.w + padding &&
    point.y >= bounds.y - padding && point.y <= bounds.y + bounds.h + padding;
}

export function hitTestHandle(
  point: NormalizedPoint,
  drawing: DrawingObject,
  strokes: readonly Stroke[],
): SelectionHandle | null {
  const radius = CANVAS_CONFIG.handleHalfSizeNormalized;
  for (const handle of getSelectionHandles(drawing, strokes)) {
    if (Math.abs(point.x - handle.point.x) <= radius && Math.abs(point.y - handle.point.y) <= radius) {
      return handle;
    }
  }
  return null;
}

export function hitTestStrokes(
  point: NormalizedPoint,
  drawing: DrawingObject,
  strokes: readonly Stroke[],
  viewWidthPx: number,
  viewHeightPx: number,
): boolean {
  const threshold = Math.max(
    CANVAS_CONFIG.hitPaddingNormalized,
    (CANVAS_CONFIG.movementThresholdPx * 1.5) / Math.max(1, viewWidthPx),
    (CANVAS_CONFIG.movementThresholdPx * 1.5) / Math.max(1, viewHeightPx),
  );
  const drawingStrokes = strokes.filter(
    (stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible",
  );
  const scaleX = Math.max(1, viewWidthPx);
  const scaleY = Math.max(1, viewHeightPx);
  const limitSquared = threshold * threshold;

  const nearSegment = (a: NormalizedPoint, b: NormalizedPoint): boolean => {
    const ax = a.x * scaleX;
    const ay = a.y * scaleY;
    const bx = b.x * scaleX;
    const by = b.y * scaleY;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const px = point.x * scaleX - ax;
    const py = point.y * scaleY - ay;
    const t = lengthSquared > 0 ? Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSquared)) : 0;
    const pxDist = px - t * dx;
    const pyDist = py - t * dy;
    return pxDist * pxDist + pyDist * pyDist <= limitSquared;
  };

  for (const stroke of drawingStrokes) {
    for (let index = 0; index < stroke.points.length; index += 1) {
      const current = transformedPoint(stroke.points[index], drawing.transform);
      if (index === 0) {
        if (nearSegment(current, current)) return true;
      } else {
        const previous = transformedPoint(stroke.points[index - 1], drawing.transform);
        if (nearSegment(previous, current)) return true;
      }
    }
  }
  return false;
}

export function findDrawingAtPoint(
  point: NormalizedPoint,
  drawings: readonly DrawingObject[],
  strokes: readonly Stroke[],
  viewWidthPx: number,
  viewHeightPx: number,
): DrawingObject | null {
  const candidates = [...drawings].reverse().filter((drawing) => drawing.visibility === "visible");
  for (const drawing of candidates) {
    const bounds = getSelectionBounds(drawing, strokes);
    if (bounds && isInsideBounds(point, bounds, 0) && hitTestStrokes(point, drawing, strokes, viewWidthPx, viewHeightPx)) {
      return drawing;
    }
  }
  return null;
}

export function clampTransformOffset(value: number): number {
  return Math.min(CANVAS_CONFIG.maxTransformOffset, Math.max(-CANVAS_CONFIG.maxTransformOffset, value));
}

export function clampScale(value: number): number {
  return Math.min(CANVAS_CONFIG.maxScale, Math.max(CANVAS_CONFIG.minScale, value));
}

export function scaleAroundPivot(
  drawing: DrawingObject,
  factor: number,
  pivot: NormalizedPoint,
): { x: number; y: number; scale: number } | null {
  if (!Number.isFinite(factor) || !Number.isFinite(pivot.x) || !Number.isFinite(pivot.y)) return null;
  const nextScale = clampScale(drawing.transform.scale * factor);
  const actualFactor = nextScale / drawing.transform.scale;
  if (Math.abs(actualFactor - 1) < CANVAS_CONFIG.scaleEpsilon) return null;
  return {
    x: clampTransformOffset(pivot.x - (pivot.x - drawing.transform.x) * actualFactor),
    y: clampTransformOffset(pivot.y - (pivot.y - drawing.transform.y) * actualFactor),
    scale: nextScale,
  };
}

export function scaleToHandle(
  drawing: DrawingObject,
  strokes: readonly Stroke[],
  handle: SelectionHandle,
  pointer: NormalizedPoint,
): { x: number; y: number; scale: number } | null {
  const bounds = getDrawingBounds(drawing, strokes);
  const centerX = bounds.x + bounds.w / 2;
  const centerY = bounds.y + bounds.h / 2;
  const anchor: NormalizedPoint = {
    x: handle.point.x - (handle.point.x - centerX) / drawing.transform.scale,
    y: handle.point.y - (handle.point.y - centerY) / drawing.transform.scale,
  };
  const isLeft = handle.id === "nw" || handle.id === "sw";
  const isTop = handle.id === "nw" || handle.id === "ne";
  const fixedX = isLeft ? bounds.x + bounds.w : bounds.x;
  const fixedY = isTop ? bounds.y + bounds.h : bounds.y;
  const rawScaleX = Math.abs(fixedX - pointer.x) / Math.max(CANVAS_CONFIG.scaleEpsilon, Math.abs(fixedX - anchor.x));
  const rawScaleY = Math.abs(fixedY - pointer.y) / Math.max(CANVAS_CONFIG.scaleEpsilon, Math.abs(fixedY - anchor.y));
  const factor = rawScaleX * rawScaleY;
  const nextScale = clampScale(drawing.transform.scale * factor);
  const actualFactor = nextScale / drawing.transform.scale;
  if (Math.abs(actualFactor - 1) < CANVAS_CONFIG.scaleEpsilon) return null;
  const nextX = clampTransformOffset(fixedX - (fixedX - centerX) * actualFactor);
  const nextY = clampTransformOffset(fixedY - (fixedY - centerY) * actualFactor);
  return { x: nextX, y: nextY, scale: nextScale };
}
