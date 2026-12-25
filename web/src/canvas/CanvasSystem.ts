import type { Owner, StrokePoint } from "../shared/contracts.js";
import { CanvasRenderer } from "./CanvasRenderer.js";
import { StrokeStore } from "./StrokeStore.js";
import type { EventRecorder } from "../memory/index.js";

export interface CanvasSystemOptions {
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  ownerSelect: HTMLSelectElement;
  undoButton: HTMLButtonElement;
  eventRecorder: EventRecorder;
}

export class CanvasSystem {
  private readonly renderer: CanvasRenderer;
  private readonly store = new StrokeStore();
  private pointerStartedAt = 0;
  private readonly sessionStartedAt = performance.now();

  public constructor(private readonly options: CanvasSystemOptions) {
    this.renderer = new CanvasRenderer(options.canvas);
    this.bindEvents();
    this.resize();
  }

  private bindEvents(): void {
    const { canvas, undoButton } = this.options;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    window.addEventListener("resize", this.resize);
    undoButton.addEventListener("click", this.undo);
  }

  private readonly resize = (): void => {
    this.renderer.resize();
    this.render();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const owner = this.selectedOwner();
    this.options.canvas.setPointerCapture(event.pointerId);
    this.pointerStartedAt = performance.now();
    const stroke = this.store.begin({
      owner,
      point: this.pointFromEvent(event, 0),
      createdAtMs: Math.round(this.pointerStartedAt - this.sessionStartedAt),
    });
    this.options.eventRecorder.record({
      type: "PLAYER_STARTED_DRAWING",
      phase_id: "MEET",
      drawing_id: stroke.group_id,
      stroke_id: stroke.stroke_id,
      payload: { owner },
    });
    this.render();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.store.getActiveStroke()) return;
    const stroke = this.store.append(this.pointFromEvent(event, performance.now() - this.pointerStartedAt));
    if (stroke) this.render();
  };

  private readonly onPointerUp = (): void => {
    const stroke = this.store.finish();
    if (!stroke) return;
    this.options.eventRecorder.record({
      type: "PLAYER_FINISHED_DRAWING",
      phase_id: "MEET",
      drawing_id: stroke.group_id,
      stroke_id: stroke.stroke_id,
      payload: { point_count: stroke.points.length, revision: stroke.revision },
    });
    this.options.eventRecorder.record({
      type: "PLAYER_ADDED_STROKE",
      phase_id: "MEET",
      drawing_id: stroke.group_id,
      stroke_id: stroke.stroke_id,
      payload: { revision: stroke.revision },
    });
    this.updateStatus(`已记录 ${stroke.points.length} 个采样点，revision ${stroke.revision}。`);
  };

  private readonly undo = (): void => {
    const owner = this.selectedOwner();
    const stroke = this.store.undo(owner);
    if (!stroke) {
      this.updateStatus(owner === "player" ? "玩家图层没有可撤销的笔迹。" : "角色图层没有可撤销的笔迹。");
      return;
    }
    this.options.eventRecorder.record({
      type: "PLAYER_UNDONE_STROKE",
      phase_id: "MEET",
      drawing_id: stroke.group_id,
      stroke_id: stroke.stroke_id,
      payload: { revision: stroke.revision, owner },
    });
    this.render();
    this.updateStatus(`已撤销 ${stroke.stroke_id}；原始笔迹保留为 hidden，revision ${stroke.revision}。`);
  };

  private selectedOwner(): Owner {
    return this.options.ownerSelect.value === "character" ? "character" : "player";
  }

  private pointFromEvent(event: PointerEvent, elapsedMs: number): StrokePoint {
    const rect = this.options.canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
      t: Math.max(0, Math.round(elapsedMs)),
    };
  }

  private render(): void {
    this.renderer.render(this.store.getVisibleStrokes());
  }

  private updateStatus(message: string): void {
    this.options.status.textContent = message;
  }
}
