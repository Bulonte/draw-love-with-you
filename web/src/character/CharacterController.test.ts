import { ActionExecutor } from "./ActionExecutor.js";
import type { ActionIntent, DrawingObject, EventType, PhaseId } from "../shared/contracts.js";
import { CharacterController } from "./CharacterController.js";

const drawing: DrawingObject = {
  v: 1,
  drawing_id: "drawing-1",
  owner: "player",
  stroke_ids: ["s-1"],
  bounds: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
  created_at_ms: 0,
  last_modified_at_ms: 0,
  semantic_candidates: [],
  transform: { x: 0, y: 0, scale: 1, rotation: 0 },
  visibility: "visible",
  revision: 1,
};

function createIntent(durationMs = 200): ActionIntent {
  return {
    action: "TRY_USE_DRAWING",
    target_drawing_id: "drawing-1",
    target_point: null,
    duration_ms: durationMs,
    emotion: "curious",
    interruptible: true,
  };
}

function createController() {
  let phase: PhaseId = "GIFT_MISUNDERSTANDING";
  const events: Array<{ type: EventType; drawing_id?: string; phase_id: PhaseId }> = [];
  const controller = new CharacterController({
    eventRecorder: { record: (input: { type: EventType; drawing_id?: string; phase_id: PhaseId }) => {
      events.push(input);
      return {} as never;
    } } as never,
    getCurrentPhase: () => phase,
    getDrawings: () => [drawing],
    onStatus: () => {},
    onCharacterDraw: async (_drawing, _points, onProgress) => {
      onProgress(1);
      return true;
    },
    onActionFinished: () => {},
  });
  return { controller, events, setPhase: (next: PhaseId) => { phase = next; } };
}

function createExecutor(phase: PhaseId, currentDrawing: DrawingObject, onAction: () => void): ActionExecutor {
  return new ActionExecutor({
    getCurrentPhase: () => phase,
    getDrawing: () => currentDrawing,
    onAction,
  });
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export async function verifyCharacterController(): Promise<void> {
  const completedCase = createController();
  assert(completedCase.controller.act(createIntent(200)), "valid action should be accepted");
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert(completedCase.events[0]?.type === "CHARACTER_TRIED_DRAWING", "completed action should record a try event");
  assert(completedCase.events[0]?.drawing_id === "drawing-1", "event should identify its target drawing");

  const { controller, events } = createController();
  assert(controller.act(createIntent()), "valid action should be accepted");
  assert(controller.isBusy(), "accepted action should be active");
  controller.interrupt();
  assert(!controller.isBusy(), "interrupt should clear active action");
  assert(events.length === 0, "interrupted action should not emit an event");

  const stalePhaseExecutor = createExecutor("CO_CREATION", drawing, () => {
    throw new Error("stale phase action executed");
  });
  assert(!stalePhaseExecutor.execute(createIntent(), "GIFT_MISUNDERSTANDING", 1), "stale phase should be rejected");
  const staleDrawing = { ...drawing, revision: 2 };
  const staleDrawingExecutor = createExecutor("GIFT_MISUNDERSTANDING", staleDrawing, () => {
    throw new Error("stale revision action executed");
  });
  assert(!staleDrawingExecutor.execute(createIntent(), "GIFT_MISUNDERSTANDING", 1), "stale revision should be rejected");

  const invalidDurationExecutor = createExecutor("GIFT_MISUNDERSTANDING", drawing, () => {});
  assert(!invalidDurationExecutor.isValidIntent(createIntent(199)), "short duration should be rejected");
  assert(!invalidDurationExecutor.isValidIntent(createIntent(5001)), "long duration should be rejected");
}
