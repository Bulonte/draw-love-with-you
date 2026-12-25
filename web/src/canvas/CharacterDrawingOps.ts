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

  public async drawResponse(
    drawingId: string,
    points: readonly StrokePoint[],
    onProgress: (progress: number) => void,
  ): Promise<boolean> {
    if (points.length < 2 || this.deps.isPlayerDrawing() || this.characterStrokeFrame !== null) return false;
    const drawing = this.deps.store.getDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible") return false;
    const startedAt = performance.now();
    this.characterStrokeCancelled = false;
    const stroke = this.deps.store.addStroke({
      owner: "character",
      drawingId,
      createdAtMs: this.deps.elapsedMs(),
      color: "blue-gray",
      width: 0.004,
      points: [{ ...points[0] }],
    });
    return new Promise((resolve) => {
      this.characterStrokeResolve = resolve;
      let nextPoint = 1;
      const drawFrame = (time: number): void => {
        if (this.deps.isPlayerDrawing() || this.characterStrokeCancelled) {
          this.characterStrokeFrame = null;
          this.characterStrokeCancelled = false;
          this.characterStrokeResolve = null;
          resolve(false);
          return;
        }
        const targetCount = Math.min(points.length, 1 + Math.floor(((time - startedAt) / 700) * (points.length - 1)));
        while (nextPoint < targetCount) {
          const sourcePoint = points[nextPoint];
          if (sourcePoint) {
            this.deps.store.appendPoint(stroke.stroke_id, { ...sourcePoint, t: Math.max(0, Math.round(time - startedAt)) });
          }
          nextPoint += 1;
        }
        this.deps.render();
        onProgress((nextPoint - 1) / (points.length - 1));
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
