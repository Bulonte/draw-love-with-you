import type {
  ActionIntent,
  CharacterActionId,
  DrawingObject,
  EventType,
  PhaseId,
  StrokePoint,
} from "../shared/contracts.js";
import type { EventRecorder } from "../memory/index.js";
import { ActionExecutor } from "./ActionExecutor.js";

export interface CharacterControllerOptions {
  eventRecorder: EventRecorder;
  getCurrentPhase: () => PhaseId;
  getDrawings: () => readonly DrawingObject[];
  onStatus: (message: string) => void;
  onCharacterDraw: (
    drawing: DrawingObject,
    points: readonly StrokePoint[],
    onProgress: (progress: number) => void,
  ) => Promise<boolean>;
  onActionFinished: () => void;
}

const ACTION_MESSAGES: Partial<Record<CharacterActionId, string>> = {
  LOOK_AT_DRAWING: "小家伙凑近看了看这张画。",
  TILT_HEAD: "小家伙歪头观察着这张画。",
  TRY_USE_DRAWING: "小家伙试着用自己的笔回应这张画。",
  HESITATE: "小家伙停顿了一下。",
  WAIT_FOR_PLAYER: "小家伙安静地等着。",
};

export class CharacterController {
  private readonly executor: ActionExecutor;
  private actionTimer: ReturnType<typeof setTimeout> | null = null;
  private isActing = false;
  private actionToken = 0;
  private pendingAction: { intent: ActionIntent; phase: PhaseId; revision: number | null } | null = null;

  public constructor(private readonly options: CharacterControllerOptions) {
    this.executor = new ActionExecutor({
      getCurrentPhase: options.getCurrentPhase,
      getDrawing: (drawingId) => this.findDrawing(drawingId),
      onAction: (action, drawing) => this.applyAction(action, drawing),
    });
  }

  public act(intent: ActionIntent): boolean {
    if (this.isActing || !this.executor.isValidIntent(intent) || !intent.interruptible) return false;
    const drawing = intent.target_drawing_id ? this.findDrawing(intent.target_drawing_id) : null;
    if (intent.target_drawing_id && !drawing) return false;
    this.pendingAction = {
      intent: { ...intent },
      phase: this.options.getCurrentPhase(),
      revision: drawing?.revision ?? null,
    };
    this.actionToken += 1;
    this.isActing = true;
    this.actionTimer = setTimeout(() => this.completeAction(), intent.duration_ms);
    return true;
  }

  public isBusy(): boolean {
    return this.isActing;
  }

  public interrupt(): void {
    this.actionToken += 1;
    if (this.actionTimer !== null) clearTimeout(this.actionTimer);
    this.actionTimer = null;
    this.pendingAction = null;
    this.isActing = false;
    this.options.onActionFinished();
  }

  private completeAction(): void {
    const pending = this.pendingAction;
    const token = this.actionToken;
    this.actionTimer = null;
    this.pendingAction = null;
    if (!pending) return;
    const drawing = pending.intent.target_drawing_id ? this.findDrawing(pending.intent.target_drawing_id) : null;
    if (!this.executor.execute(pending.intent, pending.phase, pending.revision)) {
      this.isActing = false;
      this.options.onActionFinished();
      return;
    }
    if (pending.intent.action !== "TRY_USE_DRAWING" || !drawing) {
      this.isActing = false;
      this.options.onActionFinished();
      return;
    }
    const points = this.createResponsePoints(drawing);
    void this.options.onCharacterDraw(drawing, points, (progress) => {
      if (token === this.actionToken) this.options.onStatus(`小家伙正在画回应（${Math.round(progress * 100)}%）……`);
    }).then((completed) => {
      if (token !== this.actionToken) return;
      if (completed) this.recordTriedDrawing(drawing);
      this.isActing = false;
      this.options.onActionFinished();
    }).catch(() => {
      if (token === this.actionToken) {
        this.isActing = false;
        this.options.onActionFinished();
      }
    });
  }

  private applyAction(action: CharacterActionId, drawing: DrawingObject | null): void {
    this.options.onStatus(ACTION_MESSAGES[action] ?? "小家伙做出了一个小动作。");
    const eventType = this.eventTypeFor(action);
    if (!eventType || action === "TRY_USE_DRAWING") return;
    this.options.eventRecorder.record({
      type: eventType,
      phase_id: this.options.getCurrentPhase(),
      ...(drawing ? { drawing_id: drawing.drawing_id } : {}),
      payload: { action, revision: drawing?.revision ?? null },
    });
  }

  private recordTriedDrawing(drawing: DrawingObject): void {
    this.options.eventRecorder.record({
      type: "CHARACTER_TRIED_DRAWING",
      phase_id: this.options.getCurrentPhase(),
      drawing_id: drawing.drawing_id,
      payload: { action: "TRY_USE_DRAWING", revision: drawing.revision },
    });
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
    return Array.from({ length: 13 }, (_, index) => {
      const angle = (index / 12) * Math.PI * 1.35 - Math.PI * 0.675;
      return {
        x: Math.min(0.96, Math.max(0.04, anchorX + Math.cos(angle) * radiusX * direction)),
        y: Math.min(0.96, Math.max(0.04, centerY + Math.sin(angle) * radiusY)),
        t: Math.round(index * 58),
      };
    });
  }

  private eventTypeFor(action: CharacterActionId): EventType | null {
    if (action === "TRY_USE_DRAWING") return "CHARACTER_TRIED_DRAWING";
    if (action === "PICK_UP_DRAWING" || action === "PUSH_DRAWING_TO_PLAYER") return "CHARACTER_USED_DRAWING";
    return null;
  }

  private findDrawing(drawingId: string): DrawingObject | null {
    return this.options.getDrawings().find((drawing) => drawing.drawing_id === drawingId) ?? null;
  }
}
