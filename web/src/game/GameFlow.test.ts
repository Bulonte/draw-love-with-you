import { EventRecorder } from "../memory/index.js";
import { PHASE_IDS } from "../shared/contracts.js";
import { GameFlow } from "./GameFlow.js";
import { PhaseStateMachine } from "./PhaseStateMachine.js";

function createFlow(): GameFlow {
  return new GameFlow({
    phaseStateMachine: new PhaseStateMachine(),
    eventRecorder: new EventRecorder(),
    onPhaseChanged: () => {},
  });
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

export function verifyGameFlow(): void {
  const flow = createFlow();
  assert(flow.advance("continue") === null, "advance before start must do nothing");
  flow.start();
  assert(flow.advance("continue") === "MEET", "BOOT must advance to MEET");
  assert(flow.start() === "MEET", "repeated start must preserve current phase");
  assert(flow.getEvents().length === 4, "start and one advance must emit four events");

  const completeFlow = createFlow();
  completeFlow.start();
  for (const phase of PHASE_IDS.slice(1)) {
    assert(completeFlow.getNextPhase() === phase, `expected next phase ${phase}`);
    assert(completeFlow.advance("continue") === phase, `expected to enter ${phase}`);
  }
  assert(!completeFlow.canAdvance(), "DONE must disable advance");
  assert(completeFlow.advance("continue") === null, "DONE must not advance");
  const events = completeFlow.getEvents();
  assert(events[0]?.type === "SESSION_STARTED" && events[0].phase_id === "BOOT", "session must start at BOOT");
  assert(events.filter((event) => event.type === "PHASE_ENTERED").length === PHASE_IDS.length,
    "every phase must emit PHASE_ENTERED");
  assert(events.filter((event) => event.type === "PHASE_COMPLETED").length === PHASE_IDS.length - 1,
    "each phase before DONE must emit PHASE_COMPLETED");
}
