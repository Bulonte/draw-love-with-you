import { PHASE_IDS, type GameEvent, type PhaseId } from "../shared/contracts.js";
import type { EventRecorder } from "../memory/index.js";
import { PhaseStateMachine } from "./PhaseStateMachine.js";

export const PHASE_SEQUENCE: readonly PhaseId[] = PHASE_IDS;

export interface GameFlowOptions {
  phaseStateMachine: PhaseStateMachine;
  eventRecorder: EventRecorder;
  onPhaseChanged: (phase: PhaseId) => void;
}

export class GameFlow {
  private currentIndex = -1;

  public constructor(private readonly options: GameFlowOptions) {}

  public start(): PhaseId {
    if (this.currentIndex >= 0) return this.getCurrentPhase() ?? PHASE_SEQUENCE[0];
    return this.enterAt(0, "session_started");
  }

  public advance(reason: string): PhaseId | null {
    if (this.currentIndex < 0 || this.currentIndex >= PHASE_SEQUENCE.length - 1) return null;
    const nextIndex = this.currentIndex + 1;
    const nextPhase = PHASE_SEQUENCE[nextIndex];
    if (!nextPhase) return null;
    const currentPhase = PHASE_SEQUENCE[this.currentIndex];
    if (!currentPhase) return null;
    this.options.eventRecorder.record({
      type: "PHASE_COMPLETED",
      phase_id: currentPhase,
      payload: { reason },
    });
    return this.enterAt(nextIndex, "sequential_advance");
  }

  public getCurrentPhase(): PhaseId | null {
    return this.currentIndex < 0 ? null : PHASE_SEQUENCE[this.currentIndex] ?? null;
  }

  public getNextPhase(): PhaseId | null {
    if (this.currentIndex < 0) return PHASE_SEQUENCE[0] ?? null;
    return PHASE_SEQUENCE[this.currentIndex + 1] ?? null;
  }

  public handleEvent(event: GameEvent): PhaseId | null {
    const completion = this.options.phaseStateMachine.handleEvent(event);
    return completion ? this.advance(completion.reason) : null;
  }

  public update(deltaTimeMs: number): PhaseId | null {
    const completion = this.options.phaseStateMachine.update(deltaTimeMs);
    return completion ? this.advance(completion.reason) : null;
  }

  public canAdvance(): boolean {
    return this.currentIndex >= 0 && this.currentIndex < PHASE_SEQUENCE.length - 1;
  }

  public getEvents(): readonly GameEvent[] {
    return this.options.eventRecorder.getEvents();
  }

  private enterAt(index: number, reason: string): PhaseId {
    const phase = PHASE_SEQUENCE[index];
    if (!phase) throw new Error(`Invalid phase index: ${index}`);
    this.currentIndex = index;
    this.options.phaseStateMachine.enter(phase);
    if (phase === "BOOT") {
      this.options.eventRecorder.record({ type: "SESSION_STARTED", phase_id: phase, payload: { reason } });
    }
    this.options.eventRecorder.record({
      type: "PHASE_ENTERED",
      phase_id: phase,
      payload: { reason },
    });
    this.options.onPhaseChanged(phase);
    return phase;
  }
}
