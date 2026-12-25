import { PHASE_IDS, type GameEvent, type PhaseId } from "../shared/contracts.js";

export interface GameContext {
  currentPhase: PhaseId;
}

export interface PhaseComplete {
  reason: string;
}

export interface PhaseHandler {
  enter(context: GameContext): void;
  update(deltaTimeMs: number): void;
  handleEvent(event: GameEvent): PhaseComplete | null;
  exit(next: PhaseId): void;
  consumeCompletion?(): PhaseComplete | null;
}

export class PhaseStateMachine {
  private current: PhaseId | null = null;
  private readonly context: GameContext = { currentPhase: "BOOT" };

  public constructor(private readonly handlers: Partial<Record<PhaseId, PhaseHandler>> = {}) {}

  public enter(phase: PhaseId): void {
    const expected = this.current ? PHASE_IDS[PHASE_IDS.indexOf(this.current) + 1] : PHASE_IDS[0];
    if (phase !== expected) throw new Error(`Invalid phase transition: ${this.current} -> ${phase}`);
    if (this.current) this.handlers[this.current]?.exit(phase);
    this.current = phase;
    this.context.currentPhase = phase;
    this.handlers[phase]?.enter(this.context);
  }

  public update(deltaTimeMs: number): PhaseComplete | null {
    if (!this.current) return null;
    const handler = this.handlers[this.current];
    if (!handler) return null;
    handler.update(deltaTimeMs);
    return handler.consumeCompletion?.() ?? null;
  }

  public handleEvent(event: GameEvent): PhaseComplete | null {
    if (!this.current || event.phase_id !== this.current) return null;
    return this.handlers[this.current]?.handleEvent(event) ?? null;
  }
}
