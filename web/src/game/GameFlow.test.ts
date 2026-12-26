import { describe, expect, it } from "vitest";
import { EventRecorder } from "../memory/index.js";
import { PHASE_IDS, type EventType } from "../shared/contracts.js";
import { GameFlow } from "./GameFlow.js";
import { PhaseStateMachine } from "./PhaseStateMachine.js";
import { createPhaseHandlers } from "./PhaseExperience.js";

function setup() {
  const recorder = new EventRecorder();
  const flow = new GameFlow({ phaseStateMachine: new PhaseStateMachine(createPhaseHandlers()), eventRecorder: recorder, onPhaseChanged: () => {} });
  function emit(type: EventType, payload: Record<string, unknown> = {}) {
    const event = recorder.record({ type, phase_id: flow.getCurrentPhase()!, drawing_id: "d", payload });
    flow.handleEvent(event);
    return event;
  }
  const complete = (action: string, revision = 1) => emit("CHARACTER_ACTION_RESOLVED", { result: "completed", action, revision });
  return { flow, emit, complete };
}

describe("GameFlow", () => {
  it("consumes real recorded evidence in order, including deferred end", () => {
    const { flow, emit, complete } = setup();
    expect(flow.update(0)).toBeNull();
    flow.start();
    expect(flow.update(0)).toBe("MEET");
    expect(flow.start()).toBe("MEET");
    expect(flow.getEvents()).toHaveLength(4);
    complete("LOOK_AT_POINTER");
    complete("INVITE_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 });
    expect(flow.getCurrentPhase()).toBe("IDENTITY");
    const old = complete("TRY_USE_DRAWING");
    expect(flow.handleEvent(old)).toBeNull();
    expect(flow.getCurrentPhase()).toBe("GIFT_MISUNDERSTANDING");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 });
    complete("TRY_USE_DRAWING");
    complete("HESITATE");
    emit("CHARACTER_INVITED_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 });
    complete("TRY_USE_DRAWING");
    expect(flow.update(3600000)).toBeNull();
    emit("CHARACTER_INVITED_PLAYER", { response: "accepted" });
    expect(flow.getCurrentPhase()).toBe("FREE_PAUSE");
    complete("SIT_WITH_PLAYER");
    complete("SIT_WITH_PLAYER");
    complete("SIT_WITH_PLAYER");
    expect(flow.getCurrentPhase()).toBe("ENDING");
    flow.setInteractionState({ playerDrawing: true, characterBusy: false });
    const end = emit("PLAYER_ENDED_SESSION");
    expect(flow.update(3600000)).toBeNull();
    flow.setInteractionState({ playerDrawing: false, characterBusy: false });
    expect(flow.update(0)).toBe("DONE");
    expect(flow.handleEvent(end)).toBeNull();
    expect(flow.canAdvance()).toBe(false);
    const events = flow.getEvents();
    expect(events[0]).toMatchObject({ type: "SESSION_STARTED", phase_id: "BOOT" });
    expect(events.filter(e => e.type === "PHASE_ENTERED").map(e => e.phase_id)).toEqual(PHASE_IDS);
    const exits = events.filter(e => e.type === "PHASE_COMPLETED");
    expect(exits.map(e => e.phase_id)).toEqual(PHASE_IDS.slice(0, -1));
    for (const exit of exits) expect(exit.payload.evidence_event_ids).not.toEqual([]);
  });

  it("lets the player finish the ending while the character is busy", () => {
    const { flow, emit, complete } = setup();
    flow.start(); flow.update(0); complete("LOOK_AT_POINTER"); complete("INVITE_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING", 1);
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING", 1);
    complete("HESITATE"); emit("CHARACTER_INVITED_PLAYER"); emit("PLAYER_DECLINED_CHARACTER_DRAWING", { response: "leave_as_is" });
    expect(flow.getCurrentPhase()).toBe("FREE_PAUSE");
    emit("CHARACTER_INVITED_PLAYER", { response: "accepted" }); complete("SIT_WITH_PLAYER");
    complete("LOOK_AT_DRAWING");
    complete("SIT_WITH_PLAYER");
    expect(flow.getCurrentPhase()).toBe("ENDING");
    flow.setInteractionState({ playerDrawing: false, characterBusy: true });
    emit("PLAYER_ENDED_SESSION", { reason: "explicit_end" });
    expect(flow.getCurrentPhase()).toBe("ENDING");
    flow.setInteractionState({ playerDrawing: false, characterBusy: false });
    flow.update(0);
    expect(flow.getCurrentPhase()).toBe("DONE");
  });

  it("keeps the gift phase open until the character responds to the submitted drawing", () => {
    const { flow, emit, complete } = setup();
    flow.start(); flow.update(0); complete("LOOK_AT_POINTER"); complete("INVITE_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING", 1);
    expect(flow.getCurrentPhase()).toBe("GIFT_MISUNDERSTANDING");
    emit("PLAYER_DECLINED_CHARACTER_DRAWING", { response: "leave_as_is" });
    expect(flow.getCurrentPhase()).toBe("CHARACTER_HABIT");
  });

  it("waits for a character response after a player drawing in the gift phase", () => {
    const { flow, emit, complete } = setup();
    flow.start(); flow.update(0); complete("LOOK_AT_POINTER"); complete("INVITE_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING", 1);
    expect(flow.getCurrentPhase()).toBe("GIFT_MISUNDERSTANDING");

    emit("PLAYER_SUBMITTED_DRAWING", { revision: 2 });
    complete("LOOK_AT_DRAWING", 2);
    expect(flow.getCurrentPhase()).toBe("GIFT_MISUNDERSTANDING");
    complete("TRY_USE_DRAWING", 2);
    expect(flow.getCurrentPhase()).toBe("CHARACTER_HABIT");
  });

  it("moves past co-creation when the player leaves the unfinished shape as-is", () => {
    const { flow, emit, complete } = setup();
    flow.start(); flow.update(0); complete("LOOK_AT_POINTER"); complete("INVITE_PLAYER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 }); complete("TRY_USE_DRAWING");
    complete("HESITATE"); emit("CHARACTER_INVITED_PLAYER"); emit("PLAYER_DECLINED_CHARACTER_DRAWING", { response: "leave_as_is" });
    expect(flow.getCurrentPhase()).toBe("FREE_PAUSE");
  });

  it("rejects interrupted and stale responses after a new drawing revision", () => {
    const { flow, emit, complete } = setup();
    flow.start(); flow.update(0); complete("LOOK_AT_POINTER");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 1 });
    emit("CHARACTER_ACTION_RESOLVED", { action: "TRY_USE_DRAWING", result: "interrupted" });
    emit("PLAYER_STARTED_DRAWING");
    emit("PLAYER_SUBMITTED_DRAWING", { revision: 2 });
    complete("TRY_USE_DRAWING", 1);
    expect(flow.getCurrentPhase()).toBe("IDENTITY");
    complete("TRY_USE_DRAWING", 2);
    expect(flow.getCurrentPhase()).toBe("GIFT_MISUNDERSTANDING");
  });
});
