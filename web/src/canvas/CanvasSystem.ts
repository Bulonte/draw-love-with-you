import type { DrawingObject, GameEvent, Owner, PhaseId, Stroke, StrokePoint } from "../shared/contracts.js";
import { CanvasRenderer } from "./CanvasRenderer.js";
import { DrawingStore } from "./DrawingStore.js";
import type { EventRecorder } from "../memory/index.js";

export interface CanvasSystemOptions {
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  ownerSelect: HTMLSelectElement;
  undoButton: HTMLButtonElement;
  finishDrawingButton: HTMLButtonElement;
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  onCharacterStrokeAdded: (stroke: Stroke) => void;
  onPlayerStartedDrawing: () => void;
  onPlayerFinishedDrawing: (drawing: DrawingObject) => void;
  onFactsChanged: (drawings: readonly DrawingObject[], strokes: readonly Stroke[], events: readonly GameEvent[]) => void;
}

export class CanvasSystem {
  private readonly renderer: CanvasRenderer;
  private readonly store = new DrawingStore();
  private activeStroke: Stroke | null = null;
  private characterStrokeFrame: number | null = null;
  private characterStrokeCancelled = false;
  private characterStrokeResolve: ((completed: boolean) => void) | null = null;
  private pointerStartedAt = 0;
  private readonly sessionStartedAt = performance.now();

  private elapsedMs(): number {
    return Math.round(performance.now() - this.sessionStartedAt);
  }

  public constructor(private readonly options: CanvasSystemOptions) {
    this.renderer = new CanvasRenderer(options.canvas);
    this.bindEvents();
    this.resize();
  }

  public isDrawing(): boolean {
    return this.activeStroke !== null;
  }

  public getDrawing(drawingId: string): DrawingObject | null {
    return this.store.getDrawing(drawingId);
  }

  public getDrawings(): readonly DrawingObject[] {
    return this.store.getDrawings();
  }

  public getAllStrokes(): readonly Stroke[] {
    return this.store.getAllStrokes();
  }

  public refreshFacts(): void {
    this.publishFacts();
  }

  public restoreLastHiddenStroke(): Stroke | null {
    const hiddenStroke = [...this.store.getAllStrokes()].reverse().find(
      (stroke) => stroke.owner === "player" && stroke.visibility === "hidden",
    );
    if (!hiddenStroke) return null;
    const restored = this.store.restoreStroke(hiddenStroke.stroke_id, this.elapsedMs());
    if (!restored) return null;
    this.options.eventRecorder.record({
      type: "PLAYER_RESTORED_DRAWING",
      phase_id: this.options.getCurrentPhase(),
      drawing_id: restored.group_id,
      stroke_id: restored.stroke_id,
      payload: { revision: restored.revision },
    });
    this.render();
    this.publishFacts();
    return restored;
  }

  public moveDrawing(drawingId: string, deltaX: number, deltaY: number): DrawingObject | null {
    const drawing = this.store.moveDrawing(drawingId, deltaX, deltaY, this.elapsedMs());
    if (!drawing) return null;
    this.options.eventRecorder.record({
      type: "PLAYER_MOVED_DRAWING",
      phase_id: this.options.getCurrentPhase(),
      drawing_id: drawingId,
      payload: { delta_x: deltaX, delta_y: deltaY, revision: drawing.revision },
    });
    this.render();
    this.publishFacts();
    return drawing;
  }

  public scaleDrawing(drawingId: string, factor: number): DrawingObject | null {
    const drawing = this.store.scaleDrawing(drawingId, factor, this.elapsedMs());
    if (!drawing) return null;
    this.options.eventRecorder.record({
      type: "PLAYER_SCALED_DRAWING",
      phase_id: this.options.getCurrentPhase(),
      drawing_id: drawingId,
      payload: { factor, revision: drawing.revision },
    });
    this.render();
    this.publishFacts();
    return drawing;
  }

  public exportPng(): string {
    return this.options.canvas.toDataURL("image/png");
  }

  public exportJsonl(): string {
    return this.options.eventRecorder.exportJsonl();
  }

  public async drawCharacterResponse(
    drawingId: string,
    points: readonly StrokePoint[],
    onProgress: (progress: number) => void,
  ): Promise<boolean> {
    if (points.length < 2 || this.activeStroke || this.characterStrokeFrame !== null) return false;
    const drawing = this.store.getDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible") return false;
    const startedAt = performance.now();
    this.characterStrokeCancelled = false;
    const stroke = this.store.addStroke({
      owner: "character",
      drawingId,
      createdAtMs: Math.round(startedAt - this.sessionStartedAt),
      color: "blue-gray",
      width: 0.004,
      points: [{ ...points[0] }],
    });
    return new Promise((resolve) => {
      this.characterStrokeResolve = resolve;
      let nextPoint = 1;
      const drawFrame = (time: number): void => {
        if (this.activeStroke || this.characterStrokeCancelled) {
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
            const point = { ...sourcePoint, t: Math.max(0, Math.round(time - startedAt)) };
            this.store.appendPoint(stroke.stroke_id, point);
          }
          nextPoint += 1;
        }
        this.render();
        onProgress((nextPoint - 1) / (points.length - 1));
        if (nextPoint >= points.length) {
          this.characterStrokeFrame = null;
          this.characterStrokeResolve = null;
          this.options.onCharacterStrokeAdded({ ...stroke, points: stroke.points.map((point) => ({ ...point })) });
          this.publishFacts();
          resolve(true);
          return;
        }
        this.characterStrokeFrame = requestAnimationFrame(drawFrame);
      };
      this.characterStrokeFrame = requestAnimationFrame(drawFrame);
    });
  }

  private bindEvents(): void {
    const { canvas, undoButton, finishDrawingButton } = this.options;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    window.addEventListener("resize", this.resize);
    undoButton.addEventListener("click", this.undo);
    finishDrawingButton.addEventListener("click", this.finishDrawing);
  }

  private readonly resize = (): void => {
    this.cancelCharacterStroke();
    this.renderer.resize();
    this.render();
  };

  private cancelCharacterStroke(): void {
    if (this.characterStrokeFrame === null) return;
    this.characterStrokeCancelled = true;
    cancelAnimationFrame(this.characterStrokeFrame);
    this.characterStrokeFrame = null;
    this.characterStrokeResolve?.(false);
    this.characterStrokeResolve = null;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.activeStroke) return;
    const owner = this.selectedOwner();
    if (owner === "player") this.cancelCharacterStroke();
    this.options.canvas.setPointerCapture(event.pointerId);
    this.pointerStartedAt = performance.now();
    const createdAtMs = Math.round(this.pointerStartedAt - this.sessionStartedAt);
    const drawing = this.store.getActiveDrawing(owner);
    const drawingId = drawing?.drawing_id;
    const stroke = this.store.addStroke({
      owner,
      createdAtMs,
      color: owner === "player" ? "graphite-dark" : "blue-gray",
      width: 0.004,
      points: [this.pointFromEvent(event, 0)],
    });
    this.activeStroke = stroke;
    if (owner === "player") {
      this.options.onPlayerStartedDrawing();
      this.options.eventRecorder.record({
        type: "PLAYER_STARTED_DRAWING",
        phase_id: this.options.getCurrentPhase(),
        drawing_id: drawingId ?? stroke.group_id,
        stroke_id: stroke.stroke_id,
        payload: { revision: stroke.revision },
      });
    }
    this.render();
    this.publishFacts();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.activeStroke) return;
    this.store.appendPoint(
      this.activeStroke.stroke_id,
      this.pointFromEvent(event, performance.now() - this.pointerStartedAt),
    );
    this.render();
  };

  private readonly onPointerUp = (): void => {
    const stroke = this.activeStroke;
    if (!stroke) return;
    this.activeStroke = null;
    if (stroke.owner === "player") {
      this.options.eventRecorder.record({
        type: "PLAYER_FINISHED_DRAWING",
        phase_id: this.options.getCurrentPhase(),
        drawing_id: stroke.group_id,
        stroke_id: stroke.stroke_id,
        payload: { point_count: stroke.points.length, revision: stroke.revision },
      });
      this.options.eventRecorder.record({
        type: "PLAYER_ADDED_STROKE",
        phase_id: this.options.getCurrentPhase(),
        drawing_id: stroke.group_id,
        stroke_id: stroke.stroke_id,
        payload: { revision: stroke.revision },
      });
      const drawing = this.store.getDrawings().find((candidate) => candidate.drawing_id === stroke.group_id);
      if (drawing) this.options.onPlayerFinishedDrawing({ ...drawing, bounds: { ...drawing.bounds } });
    }
    this.updateStatus(
      `${stroke.owner === "player" ? "玩家" : "测试角色"}图层：${stroke.group_id} / ${stroke.stroke_id}，revision ${stroke.revision}。`,
    );
    this.publishFacts();
  };

  private readonly undo = (): void => {
    const owner = this.selectedOwner();
    const stroke = this.store.undoLastVisible(owner);
    if (!stroke) {
      this.updateStatus(owner === "player" ? "玩家图层没有可撤销的笔迹。" : "测试角色图层没有可撤销的笔迹。");
      return;
    }
    if (owner === "player") {
      this.options.eventRecorder.record({
        type: "PLAYER_UNDONE_STROKE",
        phase_id: this.options.getCurrentPhase(),
        drawing_id: stroke.group_id,
        stroke_id: stroke.stroke_id,
        payload: { revision: stroke.revision },
      });
    }
    this.render();
    this.updateStatus(
      `已撤销 ${stroke.stroke_id}；原始笔迹保留为 hidden，${stroke.group_id} revision ${stroke.revision}。`,
    );
    this.publishFacts();
  };

  private readonly finishDrawing = (): void => {
    const owner = this.selectedOwner();
    if (this.activeStroke?.owner === owner) {
      this.updateStatus("请先抬起指针，再结束当前画作。");
      return;
    }
    const drawing = this.store.finishCurrentDrawing(owner);
    if (!drawing) {
      this.updateStatus(owner === "player" ? "玩家当前没有进行中的画作。" : "测试角色当前没有进行中的画作。");
      return;
    }
    this.updateStatus(`${drawing.drawing_id} 已完成，共 ${drawing.stroke_ids.length} 笔，revision ${drawing.revision}。`);
    this.publishFacts();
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

  private publishFacts(): void {
    this.options.onFactsChanged(
      this.store.getDrawings(),
      this.store.getAllStrokes(),
      this.options.eventRecorder.getEvents(),
    );
  }

  private render(): void {
    this.renderer.render(this.store.getVisibleStrokes(), this.store.getDrawings());
  }

  private updateStatus(message: string): void {
    this.options.status.textContent = message;
  }
}
