import type { DrawingObject, Owner, Stroke, StrokePoint } from "../shared/contracts.js";
import { CANVAS_CONFIG } from "./CanvasConfig.js";

export interface NewStrokeInput {
  owner: Owner;
  createdAtMs: number;
  color: string;
  width: number;
  points: StrokePoint[];
  drawingId?: string;
}

export class DrawingStore {
  private readonly drawings: DrawingObject[] = [];
  private readonly strokes: Stroke[] = [];
  private readonly activeDrawingByOwner = new Map<Owner, string>();
  private nextDrawingNumber = 1;
  private nextStrokeNumber = 1;

  public addStroke(input: NewStrokeInput): Stroke {
    const drawing = input.drawingId
      ? this.findDrawing(input.drawingId)
      : this.getOrCreateActiveDrawing(input.owner, input.createdAtMs);
    if (!drawing) throw new Error(`Drawing does not exist: ${input.drawingId}`);
    drawing.revision += 1;
    drawing.last_modified_at_ms = input.createdAtMs;
    const stroke: Stroke = {
      v: 1,
      stroke_id: `s-${this.nextStrokeNumber}`,
      session_id: "run-001",
      owner: input.owner,
      layer_id: input.owner === "player" ? "player-main" : "character-main",
      created_at_ms: input.createdAtMs,
      color: input.color,
      width: input.width,
      points: input.points,
      group_id: drawing.drawing_id,
      visibility: "visible",
      revision: drawing.revision,
    };
    this.nextStrokeNumber += 1;
    drawing.stroke_ids.push(stroke.stroke_id);
    this.strokes.push(stroke);
    this.syncRevision(drawing);
    this.recalculateBounds(drawing);
    return stroke;
  }

  public appendPoint(strokeId: string, point: StrokePoint): Stroke | null {
    const stroke = this.strokes.find((candidate) => candidate.stroke_id === strokeId);
    if (!stroke || stroke.visibility !== "visible") return null;
    stroke.points.push(point);
    const drawing = this.findDrawing(stroke.group_id);
    if (drawing) {
      drawing.last_modified_at_ms = stroke.created_at_ms + point.t;
      this.recalculateBounds(drawing);
    }
    return stroke;
  }

  public undoLastVisible(owner: Owner): Stroke | null {
    const stroke = [...this.strokes].reverse().find(
      (candidate) => candidate.owner === owner && candidate.visibility === "visible",
    );
    if (!stroke) return null;
    const drawing = this.findDrawing(stroke.group_id);
    if (!drawing) return null;
    drawing.revision += 1;
    drawing.last_modified_at_ms = Math.max(drawing.last_modified_at_ms, stroke.created_at_ms);
    stroke.visibility = "hidden";
    this.syncRevision(drawing);
    this.recalculateBounds(drawing);
    return stroke;
  }

  public hideStroke(strokeId: string, modifiedAtMs: number): Stroke | null {
    const stroke = this.strokes.find((candidate) => candidate.stroke_id === strokeId);
    if (!stroke || stroke.visibility !== "visible") return null;
    const drawing = this.findDrawing(stroke.group_id);
    if (!drawing) return null;
    stroke.visibility = "hidden";
    drawing.revision += 1;
    drawing.last_modified_at_ms = modifiedAtMs;
    this.syncRevision(drawing);
    this.recalculateBounds(drawing);
    return stroke;
  }

  public restoreStroke(strokeId: string, modifiedAtMs: number): Stroke | null {
    const stroke = this.strokes.find((candidate) => candidate.stroke_id === strokeId);
    if (!stroke || stroke.visibility === "visible") return null;
    const drawing = this.findDrawing(stroke.group_id);
    if (!drawing) return null;
    stroke.visibility = "visible";
    drawing.revision += 1;
    drawing.last_modified_at_ms = modifiedAtMs;
    this.syncRevision(drawing);
    this.recalculateBounds(drawing);
    return stroke;
  }

  public setTransform(
    drawingId: string,
    transform: { x: number; y: number; scale: number },
    modifiedAtMs: number,
  ): DrawingObject | null {
    const drawing = this.findDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible") return null;
    drawing.transform.x = transform.x;
    drawing.transform.y = transform.y;
    drawing.transform.scale = transform.scale;
    drawing.revision += 1;
    drawing.last_modified_at_ms = modifiedAtMs;
    this.syncRevision(drawing);
    return drawing;
  }

  public moveDrawing(drawingId: string, deltaX: number, deltaY: number, modifiedAtMs: number): DrawingObject | null {
    const drawing = this.findDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible" || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return null;
    drawing.transform.x = this.clampOffset(drawing.transform.x + deltaX);
    drawing.transform.y = this.clampOffset(drawing.transform.y + deltaY);
    drawing.revision += 1;
    drawing.last_modified_at_ms = modifiedAtMs;
    this.syncRevision(drawing);
    return drawing;
  }

  public scaleDrawing(drawingId: string, factor: number, modifiedAtMs: number): DrawingObject | null {
    const drawing = this.findDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible" || !Number.isFinite(factor)) return null;
    drawing.transform.scale = this.clampScale(drawing.transform.scale * factor);
    drawing.revision += 1;
    drawing.last_modified_at_ms = modifiedAtMs;
    this.syncRevision(drawing);
    return drawing;
  }

  public finishCurrentDrawing(owner: Owner): DrawingObject | null {
    const drawingId = this.activeDrawingByOwner.get(owner);
    if (!drawingId) return null;
    this.activeDrawingByOwner.delete(owner);
    return this.findDrawing(drawingId) ?? null;
  }

  public getVisibleStrokes(): readonly Stroke[] {
    return this.strokes.filter((stroke) => stroke.visibility === "visible");
  }

  public getAllStrokes(): readonly Stroke[] {
    return this.strokes;
  }

  public getDrawings(): readonly DrawingObject[] {
    return this.drawings.map((drawing) => ({
      ...drawing,
      stroke_ids: [...drawing.stroke_ids],
      bounds: { ...drawing.bounds },
      transform: { ...drawing.transform },
      semantic_candidates: drawing.semantic_candidates.map((candidate) => ({ ...candidate })),
    }));
  }

  public getDrawing(drawingId: string): DrawingObject | null {
    const drawing = this.findDrawing(drawingId);
    return drawing ? { ...drawing, stroke_ids: [...drawing.stroke_ids], bounds: { ...drawing.bounds }, transform: { ...drawing.transform }, semantic_candidates: [...drawing.semantic_candidates] } : null;
  }

  public getActiveDrawing(owner: Owner): DrawingObject | null {
    const drawingId = this.activeDrawingByOwner.get(owner);
    return drawingId ? this.findDrawing(drawingId) ?? null : null;
  }

  private getOrCreateActiveDrawing(owner: Owner, createdAtMs: number): DrawingObject {
    const activeId = this.activeDrawingByOwner.get(owner);
    const activeDrawing = activeId ? this.findDrawing(activeId) : undefined;
    if (activeDrawing) return activeDrawing;
    const drawing: DrawingObject = {
      v: 1,
      drawing_id: `drawing-${this.nextDrawingNumber}`,
      owner,
      stroke_ids: [],
      bounds: { x: 0, y: 0, w: 0, h: 0 },
      created_at_ms: createdAtMs,
      last_modified_at_ms: createdAtMs,
      semantic_candidates: [],
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      visibility: "visible",
      revision: 0,
    };
    this.nextDrawingNumber += 1;
    this.drawings.push(drawing);
    this.activeDrawingByOwner.set(owner, drawing.drawing_id);
    return drawing;
  }

  private findDrawing(drawingId: string): DrawingObject | undefined {
    return this.drawings.find((drawing) => drawing.drawing_id === drawingId);
  }

  private syncRevision(drawing: DrawingObject): void {
    for (const strokeId of drawing.stroke_ids) {
      const stroke = this.strokes.find((candidate) => candidate.stroke_id === strokeId);
      if (stroke) stroke.revision = drawing.revision;
    }
  }

  private clampOffset(value: number): number {
    return Math.min(CANVAS_CONFIG.maxTransformOffset, Math.max(-CANVAS_CONFIG.maxTransformOffset, value));
  }

  private clampScale(value: number): number {
    return Math.min(CANVAS_CONFIG.maxScale, Math.max(CANVAS_CONFIG.minScale, value));
  }

  private recalculateBounds(drawing: DrawingObject): void {
    const points = this.strokes
      .filter((stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible")
      .flatMap((stroke) => stroke.points);
    if (points.length === 0) {
      drawing.bounds = { x: 0, y: 0, w: 0, h: 0 };
      return;
    }
    const minX = Math.min(...points.map((point) => point.x));
    const minY = Math.min(...points.map((point) => point.y));
    const maxX = Math.max(...points.map((point) => point.x));
    const maxY = Math.max(...points.map((point) => point.y));
    drawing.bounds = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  }
}
