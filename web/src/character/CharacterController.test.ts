import { describe, it, expect, vi, afterEach } from "vitest";

afterEach(() => { vi.useRealTimers(); });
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

function createController(draw?: () => Promise<boolean>) {
  let phase: PhaseId = "GIFT_MISUNDERSTANDING";
  let currentDrawing = drawing;
  const events: Array<{ type: EventType; drawing_id?: string; phase_id: PhaseId; payload?: Record<string, unknown> }> = [];
  const controller = new CharacterController({
    eventRecorder: { record: (input: { type: EventType; drawing_id?: string; phase_id: PhaseId; payload?: Record<string, unknown> }) => {
      events.push(input);
      return {} as never;
    } } as never,
    getCurrentPhase: () => phase,
    getDrawings: () => [currentDrawing],
    onStatus: () => {},
    onCharacterDraw: async (_drawing, _points, onProgress) => {
      onProgress(1);
      return draw ? draw() : true;
    },
    onActionFinished: () => {},
  });
  return { controller, events, setPhase: (next: PhaseId) => { phase = next; }, bumpRevision: () => { currentDrawing = { ...currentDrawing, revision: currentDrawing.revision + 1 }; } };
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

describe("CharacterController action facts", () => {
  it("settles animation and queue on interrupt, ignoring late success during retry", async () => {
    vi.useFakeTimers();
    let finish!: (value: boolean) => void;
    const first = new Promise<boolean>((resolve) => { finish = resolve; });
    const draw = vi.fn().mockReturnValueOnce(first).mockResolvedValue(true);
    const { controller, events } = createController(draw);
    controller.act(createIntent());
    controller.act(createIntent());
    await vi.advanceTimersByTimeAsync(200);
    controller.interrupt();
    controller.act(createIntent());
    await vi.advanceTimersByTimeAsync(1);
    finish(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(events.filter(e => e.type === "CHARACTER_ACTION_RESOLVED").map(e => [e.payload?.action_id, e.payload?.result])).toEqual([
      ["action-1", "interrupted"], ["action-2", "interrupted"], ["action-3", "completed"],
    ]);
    expect(events.filter(e => e.type === "CHARACTER_TRIED_DRAWING")).toHaveLength(1);
    expect(controller.isBusy()).toBe(false);
  });

  it("records completed and interrupted action resolutions", async () => {
    await verifyCharacterController();
  });
});

async function verifyCharacterController(): Promise<void> {
  const completedCase = createController();
  assert(completedCase.controller.act(createIntent(200)), "valid action should be accepted");
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert(completedCase.events.some((event) => event.type === "CHARACTER_TRIED_DRAWING"), "completed action should record a try event");
  assert(completedCase.events.some((event) => event.type === "CHARACTER_ACTION_RESOLVED"), "completed action should record a resolution event");
  assert(completedCase.events.find((event) => event.type === "CHARACTER_ACTION_RESOLVED")?.drawing_id === "drawing-1", "resolution should identify its target drawing");
  assert(completedCase.events.find((event) => event.type === "CHARACTER_ACTION_RESOLVED")?.payload?.result === "completed", "resolution should report completion");

  const { controller, events } = createController();
  assert(controller.act(createIntent()), "valid action should be accepted");
  assert(controller.isBusy(), "accepted action should be active");
  controller.interrupt();
  assert(!controller.isBusy(), "interrupt should clear active action");
  assert(events.filter((event) => event.type === "CHARACTER_ACTION_RESOLVED").length === 1, "interrupted action should emit one resolution event");
  assert(events.find((event) => event.type === "CHARACTER_ACTION_RESOLVED")?.payload?.result === "interrupted", "interrupted action should report interruption");

  const staleRevisionController = createController();
  assert(staleRevisionController.controller.act(createIntent(200)), "revision action should be accepted before mutation");
  staleRevisionController.bumpRevision();
  await new Promise((resolve) => setTimeout(resolve, 220));
  assert(staleRevisionController.events.find((event) => event.type === "CHARACTER_ACTION_RESOLVED")?.payload?.result === "failed", "changed revision should fail the action");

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
