import { describe, expect, it } from "vitest";
import { EventRecorder } from "../memory/EventRecorder.js";
import { PHASE_IDS, type GameEvent, type PhaseId } from "../shared/contracts.js";
import { GameFlow } from "./GameFlow.js";
import { PhaseCompletionEvaluator, RuleBasedTransitionPolicy, type PhaseSnapshot } from "./PhaseCompletionEvaluator.js";
import { PhaseStateMachine } from "./PhaseStateMachine.js";

const evaluator = new PhaseCompletionEvaluator();
function event(type: GameEvent["type"], phase: PhaseId, payload: Record<string, unknown> = {}): GameEvent {
  return { v: 1, event_id: `${type}-${phase}`, time_ms: 1, phase_id: phase, type, actor: type.startsWith("PLAYER_") ? "player" : type.startsWith("CHARACTER_") ? "character" : "system", payload };
}
function snapshot(phase: PhaseId, events: GameEvent[], overrides: Partial<PhaseSnapshot> = {}): PhaseSnapshot {
  return { phase, phaseInstanceId: 1, playerDrawing: false, characterBusy: false, events, nextPhase: PHASE_IDS[PHASE_IDS.indexOf(phase) + 1] ?? null, ...overrides };
}

describe("PhaseCompletionEvaluator", () => {
  it("waits for a completed response after submission in IDENTITY", () => {
    const submitted = { ...event("PLAYER_SUBMITTED_DRAWING", "IDENTITY", { revision: 1 }), drawing_id: "d" };
    expect(evaluator.evaluate(snapshot("IDENTITY", [submitted])).state).toBe("pending");
    expect(evaluator.evaluate(snapshot("IDENTITY", [
      submitted,
      { ...event("CHARACTER_ACTION_RESOLVED", "IDENTITY", { action: "LOOK_AT_DRAWING", revision: 1, result: "completed" }), drawing_id: "d" },
    ])).state).toBe("pending");
    expect(evaluator.evaluate(snapshot("IDENTITY", [
      submitted,
      { ...event("CHARACTER_ACTION_RESOLVED", "IDENTITY", { action: "WAIT_FOR_PLAYER", result: "completed" }) },
    ])).state).toBe("ready");
    expect(evaluator.evaluate(snapshot("IDENTITY", [
      submitted,
      { ...event("CHARACTER_ACTION_RESOLVED", "IDENTITY", { action: "TRY_USE_DRAWING", revision: 1, result: "completed" }), drawing_id: "d" },
    ])).state).toBe("ready");
  });

  it("does not let an old response close the latest IDENTITY submission", () => {
    const oldSubmission = { ...event("PLAYER_SUBMITTED_DRAWING", "IDENTITY", { revision: 1 }), drawing_id: "d1" };
    const oldResponse = { ...event("CHARACTER_ACTION_RESOLVED", "IDENTITY", { action: "TRY_USE_DRAWING", revision: 1, result: "completed" }), drawing_id: "d1" };
    const latestSubmission = { ...event("PLAYER_SUBMITTED_DRAWING", "IDENTITY", { revision: 2 }), drawing_id: "d2" };
    expect(evaluator.evaluate(snapshot("IDENTITY", [
      oldSubmission, oldResponse, latestSubmission,
    ])).state).toBe("pending");
  });

  it("defers a ready phase while the player draws", () => {
    const result = evaluator.evaluate(snapshot("CHARACTER_HABIT", [event("CHARACTER_ACTION_RESOLVED", "CHARACTER_HABIT", { result: "completed" })], { playerDrawing: true }));
    expect(result.state).toBe("deferred");
  });

  it("keeps FREE_PAUSE open until an explicit continue choice", () => {
    expect(evaluator.evaluate(snapshot("FREE_PAUSE", [event("CHARACTER_INVITED_PLAYER", "FREE_PAUSE")])).state).toBe("pending");
    expect(evaluator.evaluate(snapshot("FREE_PAUSE", [event("CHARACTER_INVITED_PLAYER", "FREE_PAUSE", { response: "accepted" }), event("CHARACTER_ACTION_RESOLVED", "FREE_PAUSE", { action: "SIT_WITH_PLAYER", result: "completed" })])).state).toBe("ready");
  });

  it("waits for the character to stop before completing the ending", () => {
    const value = snapshot("ENDING", [event("PLAYER_ENDED_SESSION", "ENDING", { reason: "explicit_end" })], { characterBusy: true });
    expect(evaluator.evaluate(value).state).toBe("deferred");
    expect(evaluator.evaluate({ ...value, characterBusy: false }).state).toBe("ready");
  });

  it("allows the player to leave the character's gift as-is", () => {
    const value = snapshot("GIFT_MISUNDERSTANDING", [
      event("PLAYER_DECLINED_CHARACTER_DRAWING", "GIFT_MISUNDERSTANDING", { response: "leave_as_is" }),
    ]);
    expect(evaluator.evaluate(value).state).toBe("ready");
  });

  it("allows a clear co-creation decline without inventing a player drawing", () => {
    const value = snapshot("CO_CREATION", [
      event("CHARACTER_INVITED_PLAYER", "CO_CREATION"),
      event("PLAYER_DECLINED_CHARACTER_DRAWING", "CO_CREATION", { response: "leave_as_is" }),
    ]);
    expect(evaluator.evaluate(value).state).toBe("ready");
  });

  it("only proposes the fixed next phase for ready evidence", () => {
    const value = snapshot("MEET", [event("CHARACTER_ACTION_RESOLVED", "MEET", { action: "LOOK_AT_POINTER", result: "completed" })]);
    const result = evaluator.evaluate(value);
    expect(new RuleBasedTransitionPolicy().propose(value, result)?.to).toBe("IDENTITY");
    const illegal = { ...value, nextPhase: "DONE" as const };
    expect(evaluator.evaluate(illegal).state).toBe("blocked");
    expect(new RuleBasedTransitionPolicy().propose(illegal, result)).toBeNull();
    expect(new RuleBasedTransitionPolicy().propose(value, { ...result, state: "pending" })).toBeNull();
  });

  it("requires explicit end in ENDING", () => {
    expect(evaluator.evaluate(snapshot("ENDING", [])).state).toBe("pending");
    expect(evaluator.evaluate(snapshot("ENDING", [event("PLAYER_ENDED_SESSION", "ENDING")])).state).toBe("ready");
  });

  it("does not advance on a bare submit event", () => {
    const flow = new GameFlow({ phaseStateMachine: new PhaseStateMachine(), eventRecorder: new EventRecorder(), onPhaseChanged: () => {} });
    flow.start();
    flow.start();
    flow.update(0);
    expect(flow.getCurrentPhase()).toBe("MEET");
    flow.handleEvent(event("PLAYER_SUBMITTED_DRAWING", "MEET"));
    expect(flow.getCurrentPhase()).toBe("MEET");
  });
});
