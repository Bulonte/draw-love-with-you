import { CANVAS_CONFIG } from "./CanvasConfig.js";
import type { CanvasInteraction } from "./CanvasInteraction.js";
import type { DrawingStore } from "./DrawingStore.js";
import type { DrawingObject, NormalizedPoint, PhaseId } from "../shared/contracts.js";
import type { EventRecorder } from "../memory/index.js";

export interface CanvasPinchDeps {
  canvas: HTMLCanvasElement;
  store: DrawingStore;
  interaction: CanvasInteraction;
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  activePointers: Map<number, NormalizedPoint>;
  elapsedMs: () => number;
  render: () => void;
  publishFacts: () => void;
  cancelCharacterStroke: () => void;
  hideActiveDrawStroke: () => void;
}

interface PinchSession {
  firstId: number;
  secondId: number;
  lastCommitAtMs: number;
}

/** Two-pointer pinch scaling session on the normalized canvas. */
export class CanvasPinch {
  private session: PinchSession | null = null;

  public constructor(private readonly deps: CanvasPinchDeps) {}

  public isActive(): boolean {
    return this.session !== null;
  }

  public start(target: DrawingObject | null, firstId: number, secondId: number): void {
    const first = this.deps.activePointers.get(firstId);
    const second = this.deps.activePointers.get(secondId);
    if (!target || !first || !second) return;
    this.deps.cancelCharacterStroke();
    this.deps.hideActiveDrawStroke();
    const rect = this.deps.canvas.getBoundingClientRect();
    const started = this.deps.interaction.beginPinch(
      target,
      first,
      second,
      Math.max(1, rect.width),
      Math.max(1, rect.height),
    );
    if (!started) {
      this.deps.interaction.setSelection(target.drawing_id);
      return;
    }
    this.session = { firstId, secondId, lastCommitAtMs: 0 };
    this.deps.render();
  }

  public update(): void {
    if (!this.session) return;
    const first = this.deps.activePointers.get(this.session.firstId);
    const second = this.deps.activePointers.get(this.session.secondId);
    if (!first || !second) return;
    const rect = this.deps.canvas.getBoundingClientRect();
    const next = this.deps.interaction.updatePinch(first, second, Math.max(1, rect.width), Math.max(1, rect.height));
    const drawingId = this.deps.interaction.getState().selectedDrawingId;
    if (!next || !drawingId) return;
    this.deps.store.setTransform(drawingId, next, this.deps.elapsedMs());
    const now = performance.now();
    if (now - this.session.lastCommitAtMs > CANVAS_CONFIG.transformEventIntervalMs) {
      this.session.lastCommitAtMs = now;
      this.recordScale(drawingId, next.scale, this.deps.store.getDrawing(drawingId)?.revision ?? 0);
      this.deps.publishFacts();
    }
    this.deps.render();
  }

  public end(): void {
    const drawingId = this.deps.interaction.commitPinch();
    const drawing = drawingId ? this.deps.store.getDrawing(drawingId) : null;
    if (drawingId && drawing && (!this.session || performance.now() - this.session.lastCommitAtMs >= CANVAS_CONFIG.transformEventIntervalMs)) {
      this.recordScale(drawingId, drawing.transform.scale, drawing.revision);
      this.deps.publishFacts();
    }
    this.session = null;
    if (this.deps.activePointers.size === 1) {
      const [remainingId] = [...this.deps.activePointers.keys()];
      if (remainingId !== undefined) {
        try {
          this.deps.canvas.setPointerCapture(remainingId);
        } catch {
          // Remaining pointer already left the surface; no capture needed.
        }
      }
    }
    this.deps.render();
  }

  private recordScale(drawingId: string, factor: number, revision: number): void {
    this.deps.eventRecorder.record({
      type: "PLAYER_SCALED_DRAWING",
      phase_id: this.deps.getCurrentPhase(),
      drawing_id: drawingId,
      payload: { factor, revision },
    });
  }
}
