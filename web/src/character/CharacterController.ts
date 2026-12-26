import type { ActionIntent, CharacterActionId, DrawingObject, EventType, PhaseId, StrokePoint } from "../shared/contracts.js";
import type { EventRecorder } from "../memory/index.js";
import { ActionExecutor } from "./ActionExecutor.js";
import { ActionQueue } from "./ActionQueue.js";

export interface CharacterControllerOptions {
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  getDrawings: () => readonly DrawingObject[];
  onStatus: (message: string) => void;
  onActionStarted?: (action: CharacterActionId) => void;
  onCharacterDraw: (drawing: DrawingObject, points: readonly StrokePoint[], onProgress: (progress: number) => void) => Promise<boolean>;
  onActionFinished: () => void;
}

const ACTION_MESSAGES: Partial<Record<CharacterActionId, string>> = {
  LOOK_AT_DRAWING: "小家伙凑近看了看这张画。", TILT_HEAD: "小家伙歪头观察着这张画。",
  TRY_USE_DRAWING: "小家伙试着用自己的笔回应这张画。", HESITATE: "小家伙停顿了一下。", WAIT_FOR_PLAYER: "小家伙安静地等着。",
};

export type ActionResolution = "completed" | "interrupted" | "failed";

interface PendingAction {
  actionId: string;
  intent: ActionIntent;
  phase: PhaseId;
  revision: number | null;
}

export class CharacterController {
  private readonly executor: ActionExecutor;
  private readonly queue = new ActionQueue();
  private actionTimer: ReturnType<typeof setTimeout> | null = null;
  private resolveAction: (() => void) | null = null;
  private isActing = false;
  private actionToken = 0;
  private nextActionNumber = 1;
  private pendingAction: PendingAction | null = null;
  private readonly unsettled = new Map<string, PendingAction>();

  public constructor(private readonly options: CharacterControllerOptions) {
    this.executor = new ActionExecutor({ getCurrentPhase: options.getCurrentPhase, getDrawing: (id) => this.findDrawing(id), onAction: (action, drawing) => this.applyAction(action, drawing) });
  }

  public act(intent: ActionIntent): boolean {
    if (!this.executor.isValidIntent(intent) || !intent.interruptible) return false;
    const drawing = intent.target_drawing_id ? this.findDrawing(intent.target_drawing_id) : null;
    if (intent.target_drawing_id && !drawing) return false;
    const item: PendingAction = {
      actionId: `action-${this.nextActionNumber++}`,
      intent: { ...intent },
      phase: this.options.getCurrentPhase(),
      revision: drawing?.revision ?? null,
    };
    this.unsettled.set(item.actionId, item);
    this.queue.enqueue(item, async (queued) => {
      const token = this.actionToken;
      this.pendingAction = queued;
      this.isActing = true;
      this.options.onActionStarted?.(queued.intent.action);
      await new Promise<void>((resolve) => {
        this.resolveAction = resolve;
        this.actionTimer = setTimeout(() => {
          void this.completeAction().finally(() => {
            if (this.resolveAction === resolve) this.resolveAction = null;
            resolve();
          });
        }, queued.intent.duration_ms);
      });
      if (token === this.actionToken) this.options.onActionFinished();
    });
    return true;
  }

  public isBusy(): boolean { return this.isActing || this.queue.length > 0; }

  public interrupt(): void {
    this.actionToken += 1;
    this.queue.cancel();
    if (this.actionTimer !== null) clearTimeout(this.actionTimer);
    this.actionTimer = null;
    this.pendingAction = null;
    this.isActing = false;
    for (const pending of this.unsettled.values()) {
      this.resolveActionOnce(pending, "interrupted", "PLAYER_STARTED_DRAWING");
    }
    this.resolveAction?.();
    this.resolveAction = null;
    this.options.onActionFinished();
  }

  private async completeAction(): Promise<void> {
    const pending = this.pendingAction;
    const token = this.actionToken;
    this.actionTimer = null;
    this.pendingAction = null;
    if (!pending) return;
    const drawing = pending.intent.target_drawing_id ? this.findDrawing(pending.intent.target_drawing_id) : null;
    if (!this.executor.execute(pending.intent, pending.phase, pending.revision)) {
      this.resolveActionOnce(pending, "failed", "VALIDATION_REJECTED");
      this.finishAction();
      return;
    }
    if (pending.intent.action === "TRY_USE_DRAWING" && drawing) {
      try {
        const completed = await this.options.onCharacterDraw(drawing, this.createResponsePoints(drawing), (progress) => {
          if (token === this.actionToken) this.options.onStatus(`小家伙正在画回应（${Math.round(progress * 100)}%）……`);
        });
        const current = this.findDrawing(drawing.drawing_id);
        if (token === this.actionToken && completed && current?.visibility === "visible" && this.options.getCurrentPhase() === pending.phase) {
          this.recordTriedDrawing(drawing);
          this.resolveActionOnce(pending, "completed", "DRAWING_RESPONSE_FINISHED");
        } else if (token === this.actionToken) {
          this.resolveActionOnce(pending, "failed", "DRAWING_RESPONSE_FAILED");
        }
      } catch {
        if (token !== this.actionToken) return;
        this.options.onStatus("小家伙的笔停了下来。你可以接着画，或让纸面安静一会儿。");
        if (token === this.actionToken) this.resolveActionOnce(pending, "failed", "DRAWING_RESPONSE_FAILED");
      }
    } else if (token === this.actionToken) {
      this.resolveActionOnce(pending, "completed", "ACTION_FINISHED");
    }
    if (token === this.actionToken) this.finishAction();
  }

  private finishAction(): void { this.isActing = false; }

  private resolveActionOnce(action: PendingAction, result: ActionResolution, reason: string): void {
    if (!this.unsettled.delete(action.actionId)) return;
    const drawingId = action.intent.target_drawing_id;
    this.options.eventRecorder.record({
      type: "CHARACTER_ACTION_RESOLVED",
      phase_id: action.phase,
      ...(drawingId ? { drawing_id: drawingId } : {}),
      payload: {
        action_id: action.actionId,
        action: action.intent.action,
        result,
        reason,
        revision: action.revision,
      },
    });
  }

  private applyAction(action: CharacterActionId, drawing: DrawingObject | null): void {
    this.options.onStatus(ACTION_MESSAGES[action] ?? "小家伙做出了一个小动作。");
    const eventType = this.eventTypeFor(action);
    if (!eventType || action === "TRY_USE_DRAWING") return;
    this.options.eventRecorder.record({ type: eventType, phase_id: this.options.getCurrentPhase(), ...(drawing ? { drawing_id: drawing.drawing_id } : {}), payload: { action, revision: drawing?.revision ?? null } });
  }

  private recordTriedDrawing(drawing: DrawingObject): void {
    this.options.eventRecorder.record({ type: "CHARACTER_TRIED_DRAWING", phase_id: this.options.getCurrentPhase(), drawing_id: drawing.drawing_id, payload: { action: "TRY_USE_DRAWING", revision: drawing.revision } });
    this.options.onStatus("小家伙画好了它对这张画的回应。你可以继续画，或按自己的想法修改它的回应。");
  }

  private createResponsePoints(drawing: DrawingObject): StrokePoint[] {
    const bounds = drawing.bounds;
    const centerY = bounds.y + bounds.h / 2;
    const right = bounds.x + bounds.w;
    const left = bounds.x;
    const useRightSide = right + 0.08 <= 0.96;
    const anchorX = useRightSide ? right + 0.025 : Math.max(0.04, left - 0.025);
    const direction = useRightSide ? 1 : -1;
    const radiusX = Math.min(0.055, Math.max(0.018, bounds.w * 0.16));
    const radiusY = Math.min(0.045, Math.max(0.018, bounds.h * 0.2));
    return Array.from({ length: 13 }, (_, index) => ({ x: Math.min(0.96, Math.max(0.04, anchorX + Math.cos((index / 12) * Math.PI * 1.35 - Math.PI * 0.675) * radiusX * direction)), y: Math.min(0.96, Math.max(0.04, centerY + Math.sin((index / 12) * Math.PI * 1.35 - Math.PI * 0.675) * radiusY)), t: index * 58 }));
  }

  private eventTypeFor(action: CharacterActionId): EventType | null {
    if (action === "TRY_USE_DRAWING") return "CHARACTER_TRIED_DRAWING";
    if (action === "PICK_UP_DRAWING" || action === "PUSH_DRAWING_TO_PLAYER") return "CHARACTER_USED_DRAWING";
    return null;
  }

  private findDrawing(drawingId: string): DrawingObject | null { return this.options.getDrawings().find((drawing) => drawing.drawing_id === drawingId) ?? null; }
}
