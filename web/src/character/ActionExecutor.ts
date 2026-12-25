import {
  isCharacterAction,
  type ActionIntent,
  type CharacterActionId,
  type DrawingObject,
  type PhaseId,
} from "../shared/contracts.js";

export interface ActionExecutorOptions {
  getCurrentPhase: () => PhaseId;
  getDrawing: (drawingId: string) => DrawingObject | null;
  onAction: (action: CharacterActionId, drawing: DrawingObject | null) => void;
}

export class ActionExecutor {
  public constructor(private readonly options: ActionExecutorOptions) {}

  public isValidIntent(intent: ActionIntent): boolean {
    return isCharacterAction(intent.action) && this.isValidDuration(intent.duration_ms);
  }

  public execute(intent: ActionIntent, expectedPhase: PhaseId, expectedRevision: number | null): boolean {
    if (!this.isValidIntent(intent) || this.options.getCurrentPhase() !== expectedPhase) return false;
    const drawing = this.resolveDrawing(intent.target_drawing_id, expectedRevision);
    if (intent.target_drawing_id && !drawing) return false;
    this.options.onAction(intent.action, drawing);
    return true;
  }

  private isValidDuration(durationMs: number): boolean {
    return Number.isInteger(durationMs) && durationMs >= 200 && durationMs <= 5000;
  }

  private resolveDrawing(drawingId: string | null, expectedRevision: number | null): DrawingObject | null {
    if (!drawingId) return null;
    const drawing = this.options.getDrawing(drawingId);
    if (!drawing || drawing.visibility !== "visible") return null;
    if (expectedRevision !== null && drawing.revision !== expectedRevision) return null;
    return drawing;
  }
}
