import type { DrawingObject, StrokePoint } from "../shared/contracts.js";
import type { DrawingStore } from "./DrawingStore.js";
import type { EventRecorder } from "../memory/index.js";
import type { PhaseId } from "../shared/contracts.js";

export interface CharacterDrawingDeps {
  store: DrawingStore;
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  elapsedMs: () => number;
  isPlayerDrawing: () => boolean;
  render: () => void;
  publishFacts: () => void;
  clearSelection: () => void;
}

/** Character-layer incremental stroke animation and player operations on character drawings. */
export class CharacterDrawingOps {
  private characterStrokeFrame: number | null = null;
  private characterStrokeCancelled = false;
  private characterStrokeResolve: ((completed: boolean) => void) | null = null;

  public constructor(private readonly deps: CharacterDrawingDeps) {}

  public cancel(): void {
    if (this.characterStrokeFrame === null) return;
    this.characterStrokeCancelled = true;
    cancelAnimationFrame(this.characterStrokeFrame);
    this.characterStrokeFrame = null;
    this.characterStrokeResolve?.(false);
    this.characterStrokeResolve = null;
  }

  public async drawSeed(points: readonly StrokePoint[]): Promise<DrawingObject | null> {
    if (points.length < 2 || this.deps.isPlayerDrawing() || this.characterStrokeFrame !== null) return null;
    const stroke = this.deps.store.addStroke({ owner: "character", createdAtMs: this.deps.elapsedMs(), color: "blue-gray", width: 0.004, points: [{ ...points[0] }] });
    const completed = await this.animateStroke(stroke.stroke_id, points, () => undefined);
    const drawing = this.deps.store.getDrawing(stroke.group_id);
    this.deps.publishFacts();
    return completed ? drawing : null;
  }

  public async drawResponse(
    drawingId: string,
    points: readonly StrokePoint[],
    onProgress: (progress: number) => void,
    options: { color?: string; width?: number; validate?: () => boolean } = {},
  ): Promise<boolean> {
    if (points.length < 2 || this.deps.isPlayerDrawing() || this.characterStrokeFrame !== null || (options.validate && !options.validate())) return false;
    const drawing = this.deps.store.getDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible") return false;
    const stroke = this.deps.store.addStroke({ owner: "character", drawingId, createdAtMs: this.deps.elapsedMs(), color: options.color ?? "blue-gray", width: options.width ?? 0.004, points: [{ ...points[0] }] });
    return this.animateStroke(stroke.stroke_id, points, onProgress, options.validate);
  }

  public async drawPlanStroke(points: readonly StrokePoint[], color: string, width: number, validate: () => boolean, onProgress: (progress: number) => void): Promise<{ drawingId: string; completed: boolean } | null> {
    if (points.length < 2 || this.deps.isPlayerDrawing() || this.characterStrokeFrame !== null || !validate()) return null;
    const stroke = this.deps.store.addStroke({ owner: "character", createdAtMs: this.deps.elapsedMs(), color, width, points: [{ ...points[0] }] });
    const drawingId = stroke.group_id;
    const completed = await this.animateStroke(stroke.stroke_id, points, onProgress, validate);
    this.deps.publishFacts();
    return { drawingId, completed };
  }

  public async animatePlanInDrawing(drawingId: string, points: readonly StrokePoint[], color: string, width: number, validate: () => boolean, onProgress: (progress: number) => void): Promise<boolean> {
    return this.drawResponse(drawingId, points, onProgress, { color, width, validate });
  }

  private animateStroke(strokeId: string, points: readonly StrokePoint[], onProgress: (progress: number) => void, validate: () => boolean = () => true): Promise<boolean> {
    const startedAt = performance.now();
    // Honor the planned stroke timing (point.t is ms from stroke start, capped at 8000); fall back to 700ms.
    const plannedDuration = points.length > 1 ? Math.min(8000, Math.max(120, points[points.length - 1]!.t - points[0]!.t)) : 700;
    const duration = Math.max(120, plannedDuration);
    this.characterStrokeCancelled = false;
    return new Promise((resolve) => {
      this.characterStrokeResolve = resolve;
      let nextPoint = 1;
      const drawFrame = (time: number): void => {
        if (this.deps.isPlayerDrawing() || this.characterStrokeCancelled || !validate()) {
          this.characterStrokeFrame = null;
          this.characterStrokeCancelled = false;
          this.characterStrokeResolve = null;
          resolve(false);
          return;
        }
        const elapsed = time - startedAt;
        const targetCount = Math.min(points.length, 1 + Math.floor((elapsed / duration) * (points.length - 1)));
        while (nextPoint < targetCount) {
          const sourcePoint = points[nextPoint];
          if (sourcePoint) {
            this.deps.store.appendPoint(strokeId, { ...sourcePoint, t: Math.max(0, Math.round(elapsed)) });
          }
          nextPoint += 1;
        }
        this.deps.render();
        onProgress(Math.min(1, elapsed / duration));
        if (nextPoint >= points.length) {
          this.characterStrokeFrame = null;
          this.characterStrokeResolve = null;
          this.deps.publishFacts();
          resolve(true);
          return;
        }
        this.characterStrokeFrame = requestAnimationFrame(drawFrame);
      };
      this.characterStrokeFrame = requestAnimationFrame(drawFrame);
    });
  }

  public getUnfinishedSeedPoints(): StrokePoint[] {
    return [
      { x: 0.42, y: 0.48, t: 0 }, { x: 0.44, y: 0.45, t: 90 }, { x: 0.48, y: 0.44, t: 180 },
      { x: 0.52, y: 0.45, t: 270 }, { x: 0.54, y: 0.49, t: 360 }, { x: 0.52, y: 0.53, t: 450 },
      { x: 0.48, y: 0.54, t: 540 },
    ];
  }

  public accept(drawingId?: string): DrawingObject | null {
    const drawing = this.resolve(drawingId, "visible");
    if (!drawing || drawing.owner !== "character") return null;
    this.record("PLAYER_ACCEPTED_CHARACTER_DRAWING", drawing.drawing_id, { revision: drawing.revision });
    this.deps.render();
    this.deps.publishFacts();
    return drawing;
  }

  public hide(drawingId?: string): DrawingObject | null {
    const drawing = this.resolve(drawingId, "visible");
    if (!drawing || drawing.owner !== "character") return null;
    return this.hideDrawing(drawing.drawing_id, "PLAYER_HIDDEN_DRAWING");
  }

  public restore(drawingId?: string): DrawingObject | null {
    const drawing = this.resolve(drawingId, "hidden");
    if (!drawing || drawing.owner !== "character") return null;
    const hiddenStrokes = this.deps.store.getAllStrokes().filter(
      (stroke) => stroke.group_id === drawing.drawing_id && stroke.owner === "character" && stroke.visibility === "hidden",
    );
    if (hiddenStrokes.length === 0) return null;
    for (const stroke of hiddenStrokes) this.deps.store.restoreStroke(stroke.stroke_id, this.deps.elapsedMs());
    const updated = this.deps.store.getDrawing(drawing.drawing_id);
    if (updated) this.record("PLAYER_RESTORED_DRAWING", updated.drawing_id, { revision: updated.revision });
    this.deps.render();
    this.deps.publishFacts();
    return updated;
  }

  public remove(drawingId: string): DrawingObject | null {
    const drawing = this.deps.store.getDrawing(drawingId);
    if (!drawing || drawing.owner !== "character" || drawing.visibility !== "visible") return null;
    return this.hideDrawing(drawingId, "PLAYER_REMOVED_CHARACTER_DRAWING");
  }

  public removeLatestVisible(): DrawingObject | null {
    const drawing = this.resolve(undefined, "visible");
    return drawing ? this.remove(drawing.drawing_id) : null;
  }

  private hideDrawing(
    drawingId: string,
    type: "PLAYER_HIDDEN_DRAWING" | "PLAYER_REMOVED_CHARACTER_DRAWING",
  ): DrawingObject | null {
    const before = this.deps.store.getDrawing(drawingId);
    if (!before || before.visibility !== "visible") return null;
    for (const stroke of this.deps.store.getAllStrokes()) {
      if (stroke.group_id === drawingId && stroke.owner === before.owner && stroke.visibility === "visible") {
        this.deps.store.hideStroke(stroke.stroke_id, this.deps.elapsedMs());
      }
    }
    const after = this.deps.store.getDrawing(drawingId);
    if (!after) return null;
    this.deps.clearSelection();
    this.record(type, drawingId, { revision: after.revision });
    this.deps.render();
    this.deps.publishFacts();
    return after;
  }

  private resolve(drawingId: string | undefined, visibility: "visible" | "hidden"): DrawingObject | null {
    if (drawingId) return this.deps.store.getDrawing(drawingId);
    return [...this.deps.store.getDrawings()].reverse().find(
      (item) => item.owner === "character" && item.visibility === visibility,
    ) ?? null;
  }

  private record(
    type: "PLAYER_ACCEPTED_CHARACTER_DRAWING" | "PLAYER_RESTORED_DRAWING" |
      "PLAYER_HIDDEN_DRAWING" | "PLAYER_REMOVED_CHARACTER_DRAWING",
    drawingId: string,
    payload: Record<string, unknown>,
  ): void {
    this.deps.eventRecorder.record({
      type,
      phase_id: this.deps.getCurrentPhase(),
      drawing_id: drawingId,
      payload,
    });
  }
}
