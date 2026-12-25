import type { EventType, GameEvent, PhaseId } from "../shared/contracts.js";

export interface EventInput {
  type: EventType;
  phase_id: PhaseId;
  drawing_id?: string;
  stroke_id?: string;
  payload?: Record<string, unknown>;
}

export class EventRecorder {
  private readonly events: GameEvent[] = [];
  private nextEventNumber = 1;
  private readonly sessionStartedAt = performance.now();

  public record(input: EventInput): GameEvent {
    const event: GameEvent = {
      v: 1,
      event_id: `e-${this.nextEventNumber}`,
      time_ms: Math.max(0, Math.round(performance.now() - this.sessionStartedAt)),
      phase_id: input.phase_id,
      type: input.type,
      actor: input.type.startsWith("PLAYER_") ? "player" : "system",
      ...(input.drawing_id ? { drawing_id: input.drawing_id } : {}),
      ...(input.stroke_id ? { stroke_id: input.stroke_id } : {}),
      payload: input.payload ?? {},
    };
    this.events.push(event);
    this.nextEventNumber += 1;
    return event;
  }

  public getEvents(): readonly GameEvent[] {
    return this.events;
  }
}
