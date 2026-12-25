import { CANVAS_CONFIG } from "./CanvasConfig.js";
import { getSelectionBounds, getSelectionHandles, hitTestHandle, hitTestStrokes, findDrawingAtPoint, scaleAroundPivot, transformedPoint } from "./DrawingGeometry.js";
import type { DrawingObject, NormalizedPoint, Stroke } from "../shared/contracts.js";

export type CanvasInteractionMode = "draw" | "selected" | "move" | "resize" | "pinch";
export type SelectionHandleId = "nw" | "ne" | "sw" | "se";
export type TransformValue = { x: number; y: number; scale: number };

export interface CanvasInteractionState {
  mode: CanvasInteractionMode;
  selectedDrawingId: string | null;
  activeHandleId: SelectionHandleId | null;
}

export interface HitTestResult {
  kind: CanvasInteractionMode;
  drawing: DrawingObject | null;
  handle: SelectionHandleId | null;
}

interface PinchState {
  drawingId: string;
  anchor: NormalizedPoint;
  initialSpanPx: number;
  initialTransform: DrawingObject["transform"];
}

function spanPx(a: NormalizedPoint, b: NormalizedPoint, width: number, height: number): number {
  return Math.hypot((a.x - b.x) * width, (a.y - b.y) * height);
}

/** Pure state machine for selection, drag move, handle resize, and touch pinch scaling. */
export class CanvasInteraction {
  private mode: CanvasInteractionMode = "draw";
  private selectedDrawingId: string | null = null;
  private activeHandleId: SelectionHandleId | null = null;
  private lastMovePoint: NormalizedPoint | null = null;
  private moveDelta: NormalizedPoint = { x: 0, y: 0 };
  private pinch: PinchState | null = null;

  public getState(): CanvasInteractionState {
    return { mode: this.mode, selectedDrawingId: this.selectedDrawingId, activeHandleId: this.activeHandleId };
  }

  public isTransforming(): boolean {
    return this.mode === "move" || this.mode === "resize" || this.mode === "pinch";
  }

  public setSelection(drawingId: string | null): void {
    this.cancelTransform();
    this.selectedDrawingId = drawingId;
    this.mode = drawingId ? "selected" : "draw";
  }

  public clearSelection(): void {
    this.setSelection(null);
  }

  public cancelTransform(): void {
    this.pinch = null;
    this.lastMovePoint = null;
    this.moveDelta = { x: 0, y: 0 };
    this.activeHandleId = null;
    this.mode = this.selectedDrawingId ? "selected" : "draw";
  }

  public resolvePointerDown(
    point: NormalizedPoint,
    activePointerCount: number,
    drawings: readonly DrawingObject[],
    strokes: readonly Stroke[],
    viewWidthPx: number,
    viewHeightPx: number,
  ): HitTestResult {
    if (activePointerCount >= 2) {
      const selected = this.findSelected(drawings);
      return { kind: "pinch", drawing: selected ?? findDrawingAtPoint(point, drawings, strokes, viewWidthPx, viewHeightPx), handle: null };
    }
    const selected = this.findSelected(drawings);
    if (selected) {
      const handle = hitTestHandle(point, selected, strokes);
      if (handle) return this.setHandle(selected, handle.id);
      if (hitTestStrokes(point, selected, strokes, viewWidthPx, viewHeightPx)) {
        this.beginMove(selected, point);
        return { kind: "move", drawing: selected, handle: null };
      }
    }
    const hit = findDrawingAtPoint(point, drawings, strokes, viewWidthPx, viewHeightPx);
    if (hit) {
      const handle = hitTestHandle(point, hit, strokes);
      if (handle) return this.setHandle(hit, handle.id);
      this.beginMove(hit, point);
      return { kind: "move", drawing: hit, handle: null };
    }
    this.clearSelection();
    return { kind: "draw", drawing: null, handle: null };
  }

  public beginMove(drawing: DrawingObject, pointer: NormalizedPoint): void {
    this.selectedDrawingId = drawing.drawing_id;
    this.activeHandleId = null;
    this.lastMovePoint = pointer;
    this.moveDelta = { x: 0, y: 0 };
    this.mode = "move";
  }

  public updateMove(pointer: NormalizedPoint): NormalizedPoint | null {
    if (this.mode !== "move" || !this.lastMovePoint) return null;
    const delta = { x: pointer.x - this.lastMovePoint.x, y: pointer.y - this.lastMovePoint.y };
    this.lastMovePoint = pointer;
    this.moveDelta = { x: this.moveDelta.x + delta.x, y: this.moveDelta.y + delta.y };
    return delta;
  }

  public commitMove(): NormalizedPoint | null {
    const delta = this.moveDelta;
    this.lastMovePoint = null;
    this.moveDelta = { x: 0, y: 0 };
    this.mode = this.selectedDrawingId ? "selected" : "draw";
    return Math.hypot(delta.x, delta.y) > 0 ? delta : null;
  }

  public resolveResizeScale(
    drawing: DrawingObject,
    strokes: readonly Stroke[],
    handleId: SelectionHandleId,
    pointer: NormalizedPoint,
    viewWidthPx: number,
    viewHeightPx: number,
  ): TransformValue | null {
    const bounds = getSelectionBounds(drawing, strokes);
    const handle = getSelectionHandles(drawing, strokes).find((candidate) => candidate.id === handleId);
    if (!bounds || !handle) return null;
    const anchor = {
      x: handleId === "nw" || handleId === "sw" ? bounds.x + bounds.w : bounds.x,
      y: handleId === "nw" || handleId === "ne" ? bounds.y + bounds.h : bounds.y,
    };
    const factor = spanPx(pointer, anchor, viewWidthPx, viewHeightPx) /
      Math.max(1, spanPx(handle.point, anchor, viewWidthPx, viewHeightPx));
    return scaleAroundPivot(drawing, factor, anchor);
  }

  public commitResize(): void {
    this.activeHandleId = null;
    this.mode = this.selectedDrawingId ? "selected" : "draw";
  }

  public beginPinch(
    drawing: DrawingObject,
    pointerA: NormalizedPoint,
    pointerB: NormalizedPoint,
    viewWidthPx: number,
    viewHeightPx: number,
  ): boolean {
    const distance = spanPx(pointerA, pointerB, viewWidthPx, viewHeightPx);
    if (distance < CANVAS_CONFIG.minPinchSpanPx) return false;
    const midpoint = { x: (pointerA.x + pointerB.x) / 2, y: (pointerA.y + pointerB.y) / 2 };
    const inverse = {
      x: -drawing.transform.x,
      y: -drawing.transform.y,
      scale: 1 / drawing.transform.scale,
      rotation: 0,
    };
    this.pinch = {
      drawingId: drawing.drawing_id,
      anchor: transformedPoint(midpoint, inverse),
      initialSpanPx: distance,
      initialTransform: { ...drawing.transform },
    };
    this.selectedDrawingId = drawing.drawing_id;
    this.activeHandleId = null;
    this.lastMovePoint = null;
    this.moveDelta = { x: 0, y: 0 };
    this.mode = "pinch";
    return true;
  }

  public updatePinch(
    pointerA: NormalizedPoint,
    pointerB: NormalizedPoint,
    viewWidthPx: number,
    viewHeightPx: number,
  ): TransformValue | null {
    if (!this.pinch) return null;
    const distance = spanPx(pointerA, pointerB, viewWidthPx, viewHeightPx);
    if (distance < CANVAS_CONFIG.minPinchSpanPx) return null;
    const base: DrawingObject = {
      v: 1,
      drawing_id: this.pinch.drawingId,
      owner: "player",
      stroke_ids: [],
      bounds: { x: 0, y: 0, w: 0, h: 0 },
      created_at_ms: 0,
      last_modified_at_ms: 0,
      semantic_candidates: [],
      transform: { ...this.pinch.initialTransform },
      visibility: "visible",
      revision: 0,
    };
    return scaleAroundPivot(base, distance / this.pinch.initialSpanPx, this.pinch.anchor);
  }

  public commitPinch(): string | null {
    const drawingId = this.mode === "pinch" ? this.selectedDrawingId : null;
    this.pinch = null;
    this.mode = this.selectedDrawingId ? "selected" : "draw";
    return drawingId;
  }

  private setHandle(drawing: DrawingObject, handleId: SelectionHandleId): HitTestResult {
    this.selectedDrawingId = drawing.drawing_id;
    this.activeHandleId = handleId;
    this.mode = "resize";
    return { kind: "resize", drawing, handle: handleId };
  }

  private findSelected(drawings: readonly DrawingObject[]): DrawingObject | null {
    return this.selectedDrawingId
      ? drawings.find((drawing) => drawing.drawing_id === this.selectedDrawingId && drawing.visibility === "visible") ?? null
      : null;
  }
}
