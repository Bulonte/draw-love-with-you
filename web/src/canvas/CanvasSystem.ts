import type { DrawingObject, GameEvent, Owner, PhaseId, Stroke, StrokePoint } from "../shared/contracts.js";
import { CANVAS_CONFIG } from "./CanvasConfig.js";
import { CanvasPinch } from "./CanvasPinch.js";
import { CanvasRenderer } from "./CanvasRenderer.js";
import { CanvasInteraction } from "./CanvasInteraction.js";
import { CharacterDrawingOps } from "./CharacterDrawingOps.js";
import { DrawingStore } from "./DrawingStore.js";
import { clampScale, clampTransformOffset } from "./DrawingGeometry.js";
import type { EventRecorder } from "../memory/index.js";

export interface CanvasSystemOptions {
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  ownerSelect?: HTMLSelectElement;
  undoButton: HTMLButtonElement;
  finishDrawingButton: HTMLButtonElement;
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  onCharacterStrokeAdded: (stroke: Stroke) => void;
  onPlayerStartedDrawing: () => void;
  onPlayerMovedDrawing?: (drawing: DrawingObject) => void;
  onPlayerFinishedDrawing: (drawing: DrawingObject) => void;
  onFactsChanged: (drawings: readonly DrawingObject[], strokes: readonly Stroke[], events: readonly GameEvent[]) => void;
}

interface ActiveDrawStroke {
  stroke: Stroke;
  pointerId: number;
  lastPoint: NormalizedPoint;
}

type NormalizedPoint = { x: number; y: number };
type CanvasEventType =
  | "PLAYER_STARTED_DRAWING" | "PLAYER_FINISHED_DRAWING" | "PLAYER_ADDED_STROKE" | "PLAYER_UNDONE_STROKE"
  | "PLAYER_MOVED_DRAWING" | "PLAYER_SCALED_DRAWING" | "PLAYER_HIDDEN_DRAWING" | "PLAYER_RESTORED_DRAWING"
  | "PLAYER_ACCEPTED_CHARACTER_DRAWING" | "PLAYER_DECLINED_CHARACTER_DRAWING" | "PLAYER_REMOVED_CHARACTER_DRAWING" | "PLAYER_SUBMITTED_DRAWING"
  | "CHARACTER_INVITED_PLAYER";

/** Pointer input adapter: routes events to CanvasInteraction, DrawingStore, and EventRecorder. */
export class CanvasSystem {
  private readonly renderer: CanvasRenderer;
  private readonly store = new DrawingStore();
  private readonly interaction = new CanvasInteraction();
  private readonly characterOps: CharacterDrawingOps;
  private readonly pinch: CanvasPinch;
  private readonly activePointers = new Map<number, NormalizedPoint>();
  private activeDrawStroke: ActiveDrawStroke | null = null;
  private pointerStartedAt = 0;
  private readonly sessionStartedAt = performance.now();

  public constructor(private readonly options: CanvasSystemOptions) {
    this.renderer = new CanvasRenderer(options.canvas);
    this.characterOps = new CharacterDrawingOps({
      store: this.store,
      eventRecorder: options.eventRecorder,
      getCurrentPhase: options.getCurrentPhase,
      elapsedMs: () => this.elapsedMs(),
      isPlayerDrawing: () => this.activeDrawStroke !== null,
      render: () => this.render(),
      publishFacts: () => this.publishFacts(),
      clearSelection: () => this.interaction.clearSelection(),
    });
    this.pinch = new CanvasPinch({
      canvas: options.canvas,
      store: this.store,
      interaction: this.interaction,
      eventRecorder: options.eventRecorder,
      getCurrentPhase: options.getCurrentPhase,
      activePointers: this.activePointers,
      elapsedMs: () => this.elapsedMs(),
      render: () => this.render(),
      publishFacts: () => this.publishFacts(),
      cancelCharacterStroke: () => this.characterOps.cancel(),
      hideActiveDrawStroke: () => this.hideActiveDrawStroke(),
    });
    this.bindEvents();
    this.resize();
  }

  public isDrawing(): boolean {
    return this.activeDrawStroke !== null;
  }

  public getCanvasRevision(): number { return this.store.getDrawings().reduce((sum, drawing) => sum + drawing.revision, 0); }

  public isTransforming(): boolean {
    return this.interaction.isTransforming();
  }
  public getSelectedDrawingId(): string | null {
    return this.interaction.getState().selectedDrawingId;
  }

  public selectDrawing(drawingId: string | null): boolean {
    if (drawingId !== null) {
      const drawing = this.store.getDrawing(drawingId);
      if (!drawing || drawing.visibility !== "visible") return false;
    }
    this.interaction.setSelection(drawingId);
    this.render();
    return true;
  }

  public exportPng(maxDimension = Infinity): string {
    const source = this.options.canvas;
    this.renderer.render(this.store.getVisibleStrokes(), this.store.getDrawings(), null);
    try {
      const scale = maxDimension / Math.max(source.width, source.height);
      if (scale >= 1) return source.toDataURL("image/png");
      const output = document.createElement("canvas");
      output.width = Math.max(1, Math.round(source.width * scale));
      output.height = Math.max(1, Math.round(source.height * scale));
      const context = output.getContext("2d");
      if (!context) throw new Error("canvas 2d context is unavailable");
      context.drawImage(source, 0, 0, output.width, output.height);
      return output.toDataURL("image/png");
    } finally {
      this.render();
    }
  }

  public exportJsonl(): string {
    return this.options.eventRecorder.exportJsonl();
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
  public undoLastStroke(): boolean {
    const stroke = this.store.undoLastVisible("player");
    if (!stroke) return false;
    this.interaction.clearSelection();
    this.record("PLAYER_UNDONE_STROKE", stroke.group_id, { revision: stroke.revision }, stroke.stroke_id);
    this.render();
    this.publishFacts();
    return true;
  }

  public restoreLastHiddenStroke(): Stroke | null {
    const hiddenStroke = [...this.store.getAllStrokes()].reverse().find(
      (stroke) => stroke.owner === "player" && stroke.visibility === "hidden",
    );
    if (!hiddenStroke) return null;
    const restored = this.store.restoreStroke(hiddenStroke.stroke_id, this.elapsedMs());
    if (!restored) return null;
    this.record("PLAYER_RESTORED_DRAWING", restored.group_id, { revision: restored.revision }, restored.stroke_id);
    this.render();
    this.publishFacts();
    return restored;
  }

  public finishCurrentDrawing(): DrawingObject | null {
    if (this.activeDrawStroke) return null;
    const drawing = this.store.finishCurrentDrawing("player");
    if (!drawing) return null;
    this.record("PLAYER_SUBMITTED_DRAWING", drawing.drawing_id, { revision: drawing.revision });
    this.render();
    this.options.onPlayerFinishedDrawing(drawing);
    this.publishFacts();
    return drawing;
  }

  public moveDrawing(drawingId: string, deltaX: number, deltaY: number): DrawingObject | null {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return null;
    this.characterOps.cancel();
    const drawing = this.store.moveDrawing(drawingId, deltaX, deltaY, this.elapsedMs());
    if (!drawing) return null;
    this.record("PLAYER_MOVED_DRAWING", drawingId, { delta_x: deltaX, delta_y: deltaY, revision: drawing.revision });
    this.render();
    this.publishFacts();
    return drawing;
  }

  public scaleDrawing(drawingId: string, factor: number): DrawingObject | null {
    const current = this.store.getDrawing(drawingId);
    if (!current || !Number.isFinite(factor)) return null;
    return this.applyTransform(drawingId, {
      x: current.transform.x,
      y: current.transform.y,
      scale: clampScale(current.transform.scale * factor),
    });
  }

  public setDrawingTransform(drawingId: string, transform: { x: number; y: number; scale: number }): DrawingObject | null {
    return this.applyTransform(drawingId, {
      x: clampTransformOffset(transform.x),
      y: clampTransformOffset(transform.y),
      scale: clampScale(transform.scale),
    });
  }

  public acceptCharacterDrawing(drawingId?: string): DrawingObject | null {
    return this.characterOps.accept(drawingId);
  }

  public hideCharacterDrawing(drawingId?: string): DrawingObject | null {
    return this.characterOps.hide(drawingId);
  }

  public restoreCharacterDrawing(drawingId?: string): DrawingObject | null {
    return this.characterOps.restore(drawingId);
  }

  public removeLatestCharacterDrawing(): DrawingObject | null {
    return this.characterOps.removeLatestVisible();
  }

  public declineCharacterDrawing(): boolean {
    const phase = this.options.getCurrentPhase();
    const drawing = this.getDrawings().slice().reverse().find((item) => item.owner === "character" && item.visibility === "visible");
    // ADR-0001 addendum: allowed in CO_CREATION and in the gift waiting window (a visible character
    // drawing exists in GIFT_MISUNDERSTANDING / FREE_PAUSE). The event still means "leave it as is".
    const giftWaitingWindow = (phase === "GIFT_MISUNDERSTANDING" || phase === "FREE_PAUSE") && drawing !== undefined;
    if (phase !== "CO_CREATION" && !giftWaitingWindow) return false;
    this.record("PLAYER_DECLINED_CHARACTER_DRAWING", drawing?.drawing_id ?? "", { response: "leave_as_is" });
    this.publishFacts();
    return true;
  }

  public removeCharacterDrawing(drawingId: string): DrawingObject | null {
    return this.characterOps.remove(drawingId);
  }

  public async drawCharacterSeed(): Promise<DrawingObject | null> {
    return this.drawCharacterPoints(this.characterOps.getUnfinishedSeedPoints());
  }

  public async drawCharacterPoints(points: readonly StrokePoint[]): Promise<DrawingObject | null> {
    const drawing = await this.characterOps.drawSeed(points);
    if (drawing && points.length === 7 && this.options.getCurrentPhase() === "CO_CREATION") {
      this.record("CHARACTER_INVITED_PLAYER", drawing.drawing_id, { invitation: "add_a_line", seed_complete: true });
    }
    return drawing;
  }

  public drawCharacterResponse(
    drawingId: string,
    points: readonly StrokePoint[],
    onProgress: (progress: number) => void,
  ): Promise<boolean> {
    return this.characterOps.drawResponse(drawingId, points, onProgress);
  }

  public cancelCharacterDrawing(): void { this.characterOps.cancel(); }

  public drawCharacterPlanStroke(points: readonly StrokePoint[], color: string, width: number, validate: () => boolean, onProgress: (progress: number) => void): Promise<{ drawingId: string; completed: boolean } | null> {
    return this.characterOps.drawPlanStroke(points, color, width, validate, onProgress);
  }

  public drawCharacterPlanOnDrawing(drawingId: string, points: readonly StrokePoint[], color: string, width: number, validate: () => boolean, onProgress: (progress: number) => void): Promise<boolean> {
    return this.characterOps.animatePlanInDrawing(drawingId, points, color, width, validate, onProgress);
  }

  private bindEvents(): void {
    const { canvas, undoButton, finishDrawingButton } = this.options;
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerUp);
    canvas.addEventListener("lostpointercapture", this.onPointerUp);
    window.addEventListener("resize", this.resize);
    window.addEventListener("paper-asset-ready", this.render);
    // Only the legacy owner-select sandbox owns its toolbar. The game binds player commands in main.ts.
    if (this.options.ownerSelect) {
      undoButton.addEventListener("click", this.undo);
      finishDrawingButton.addEventListener("click", this.finishDrawing);
    }
  }

  private readonly resize = (): void => {
    this.characterOps.cancel();
    this.renderer.resize();
    this.render();
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (this.activeDrawStroke) return;
    const point = this.pointFromEvent(event);
    this.activePointers.set(event.pointerId, point);
    const view = this.viewSizePx();
    const resolution = this.interaction.resolvePointerDown(
      point,
      this.activePointers.size,
      this.store.getDrawings(),
      this.store.getAllStrokes(),
      view.width,
      view.height,
    );
    try {
      this.options.canvas.setPointerCapture(event.pointerId);
    } catch {
      // A pointer already released by the browser must not break interaction state.
    }
    if (resolution.kind === "pinch") {
      this.startPinch(resolution.drawing);
      return;
    }
    if (resolution.kind !== "draw") {
      this.render();
      return;
    }
    this.startDrawStroke(event, point);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const point = this.pointFromEvent(event);
    if (this.activePointers.has(event.pointerId)) this.activePointers.set(event.pointerId, point);
    const state = this.interaction.getState();
    if (this.pinch.isActive()) {
      this.pinch.update();
      return;
    }
    if (state.mode === "move") {
      this.updateDragMove(point, state.selectedDrawingId);
      return;
    }
    if (state.mode === "resize") {
      this.updateHandleResize(point, state.selectedDrawingId, state.activeHandleId);
      return;
    }
    if (this.activeDrawStroke?.pointerId !== event.pointerId) return;
    const rect = this.options.canvas.getBoundingClientRect();
    const dx = (point.x - this.activeDrawStroke.lastPoint.x) * rect.width;
    const dy = (point.y - this.activeDrawStroke.lastPoint.y) * rect.height;
    if (Math.hypot(dx, dy) < CANVAS_CONFIG.minSampleDistancePx) return;
    this.activeDrawStroke.lastPoint = point;
    this.store.appendPoint(
      this.activeDrawStroke.stroke.stroke_id,
      { ...point, t: Math.max(0, Math.round(performance.now() - this.pointerStartedAt)) },
    );
    this.render();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.activePointers.delete(event.pointerId) && this.activeDrawStroke?.pointerId !== event.pointerId) return;
    if (this.pinch.isActive()) {
      if (this.activePointers.size < 2) this.pinch.end();
      return;
    }
    if (this.activeDrawStroke?.pointerId === event.pointerId) {
      this.endDrawStroke();
      return;
    }
    if (this.activePointers.size === 0) {
      const mode = this.interaction.getState().mode;
      if (mode === "move" || mode === "resize") this.commitTransform(mode);
    }
  };

  private updateDragMove(point: NormalizedPoint, drawingId: string | null): void {
    const delta = this.interaction.updateMove(point);
    if (!delta || !drawingId) return;
    const drawing = this.store.moveDrawing(drawingId, delta.x, delta.y, this.elapsedMs());
    if (drawing) this.render();
  }

  private updateHandleResize(point: NormalizedPoint, drawingId: string | null, handleId: string | null): void {
    const drawing = drawingId ? this.store.getDrawing(drawingId) : null;
    if (!drawing || !handleId) return;
    const view = this.viewSizePx();
    const match = this.interaction.resolveResizeScale(
      drawing,
      this.store.getAllStrokes(),
      handleId as "nw" | "ne" | "sw" | "se",
      point,
      view.width,
      view.height,
    );
    if (match) {
      this.store.setTransform(drawing.drawing_id, match, this.elapsedMs());
      this.render();
    }
  }

  private startDrawStroke(event: PointerEvent, point: NormalizedPoint): void {
    const owner = this.selectedOwner();
    if (owner === "player") this.characterOps.cancel();
    this.pointerStartedAt = performance.now();
    const active = this.store.getActiveDrawing(owner);
    const stroke = this.store.addStroke({
      owner,
      createdAtMs: this.elapsedMs(),
      color: owner === "player" ? "graphite-dark" : "blue-gray",
      width: 0.004,
      points: [{ ...point, t: 0 }],
    });
    this.activeDrawStroke = { stroke, pointerId: event.pointerId, lastPoint: point };
    this.interaction.clearSelection();
    if (owner === "player") {
      this.options.onPlayerStartedDrawing();
      this.record("PLAYER_STARTED_DRAWING", active?.drawing_id ?? stroke.group_id, { revision: stroke.revision }, stroke.stroke_id);
    }
    this.render();
    this.publishFacts();
  }

  private endDrawStroke(): void {
    const active = this.activeDrawStroke;
    if (!active) return;
    this.activeDrawStroke = null;
    const stroke = active.stroke;
    if (stroke.owner === "player") {
      this.record("PLAYER_FINISHED_DRAWING", stroke.group_id, { point_count: stroke.points.length, revision: stroke.revision }, stroke.stroke_id);
      this.record("PLAYER_ADDED_STROKE", stroke.group_id, { revision: stroke.revision }, stroke.stroke_id);
      const drawing = this.store.getDrawing(stroke.group_id);
      if (drawing) this.options.onPlayerFinishedDrawing(drawing);
    }
    this.updateStatus(
      `${stroke.owner === "player" ? "玩家" : "测试角色"}图层：${stroke.group_id} / ${stroke.stroke_id}，revision ${stroke.revision}。`,
    );
    this.publishFacts();
  }

  private startPinch(target: DrawingObject | null): void {
    const [firstId, secondId] = [...this.activePointers.keys()];
    if (firstId !== undefined && secondId !== undefined) this.pinch.start(target, firstId, secondId);
  }

  private hideActiveDrawStroke(): void {
    if (!this.activeDrawStroke) return;
    this.store.hideStroke(this.activeDrawStroke.stroke.stroke_id, this.elapsedMs());
    this.activeDrawStroke = null;
  }

  private commitTransform(mode: "move" | "resize"): void {
    if (mode === "move") this.interaction.commitMove();
    else this.interaction.commitResize();
    const drawingId = this.interaction.getState().selectedDrawingId;
    const drawing = drawingId ? this.store.getDrawing(drawingId) : null;
    if (!drawingId || !drawing) return;
    if (mode === "move") {
      this.record("PLAYER_MOVED_DRAWING", drawingId, { revision: drawing.revision });
      this.options.onPlayerMovedDrawing?.(drawing);
    } else this.record("PLAYER_SCALED_DRAWING", drawingId, { factor: drawing.transform.scale, revision: drawing.revision });
    this.render();
    this.publishFacts();
  }

  private applyTransform(drawingId: string, transform: { x: number; y: number; scale: number }): DrawingObject | null {
    const current = this.store.getDrawing(drawingId);
    if (!current || current.visibility !== "visible") return null;
    if (current.transform.x === transform.x && current.transform.y === transform.y && current.transform.scale === transform.scale) {
      return current;
    }
    this.characterOps.cancel();
    const updated = this.store.setTransform(drawingId, transform, this.elapsedMs());
    if (!updated) return null;
    if (current.transform.scale !== transform.scale) {
      this.record("PLAYER_SCALED_DRAWING", drawingId, { factor: updated.transform.scale, revision: updated.revision });
    } else {
      this.record("PLAYER_MOVED_DRAWING", drawingId, {
        delta_x: updated.transform.x - current.transform.x,
        delta_y: updated.transform.y - current.transform.y,
        revision: updated.revision,
      });
    }
    this.render();
    this.publishFacts();
    return updated;
  }

  private readonly undo = (): void => {
    const owner = this.selectedOwner();    const stroke = this.store.undoLastVisible(owner);
    if (!stroke) {
      this.updateStatus(owner === "player" ? "玩家图层没有可撤销的笔迹。" : "测试角色图层没有可撤销的笔迹。");
      return;
    }
    if (owner === "player") {
      this.interaction.clearSelection();
      this.record("PLAYER_UNDONE_STROKE", stroke.group_id, { revision: stroke.revision }, stroke.stroke_id);
    }
    this.render();
    this.updateStatus(
      `已撤销 ${stroke.stroke_id}；原始笔迹保留为 hidden，${stroke.group_id} revision ${stroke.revision}。`,
    );
    this.publishFacts();
  };

  private readonly finishDrawing = (): void => {
    const owner = this.selectedOwner();
    if (this.activeDrawStroke?.stroke.owner === owner) {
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

  private record(
    type: CanvasEventType,
    drawingId: string,
    payload: Record<string, unknown>,
    strokeId?: string,
  ): void {
    this.options.eventRecorder.record({
      type,
      phase_id: this.options.getCurrentPhase(),
      drawing_id: drawingId,
      ...(strokeId ? { stroke_id: strokeId } : {}),
      payload,
    });
  }

  private viewSizePx(): { width: number; height: number } {
    const rect = this.options.canvas.getBoundingClientRect();
    return { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
  }

  private selectedOwner(): Owner {
    return this.options.ownerSelect?.value === "character" ? "character" : "player";
  }

  private pointFromEvent(event: PointerEvent): NormalizedPoint {
    const rect = this.options.canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  private publishFacts(): void {
    this.options.onFactsChanged(this.store.getDrawings(), this.store.getAllStrokes(), this.options.eventRecorder.getEvents());
  }

  private render(): void {
    this.renderer.render(this.store.getVisibleStrokes(), this.store.getDrawings(), this.interaction.getState().selectedDrawingId);
  }

  private updateStatus(message: string): void {
    this.options.status.textContent = message;
  }

  private elapsedMs(): number {
    return Math.round(performance.now() - this.sessionStartedAt);
  }
}
