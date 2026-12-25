import type { Actor, EventType, GameEvent, PhaseId } from "../shared/contracts.js";

export interface EventInput {
  type: EventType;
  phase_id: PhaseId;
  drawing_id?: string;
  stroke_id?: string;
  payload?: Record<string, unknown>;
}

const PLAYER_EVENT_PREFIX = "PLAYER_";
const CHARACTER_EVENT_PREFIX = "CHARACTER_";

function actorFor(type: EventType): Actor {
  if (type.startsWith(PLAYER_EVENT_PREFIX)) return "player";
  if (type.startsWith(CHARACTER_EVENT_PREFIX)) return "character";
  return "system";
}

export class EventRecorder {
  private readonly events: GameEvent[] = [];
  private nextEventNumber = 1;
  private lastTimeMs = -1;
  private readonly sessionStartedAt = performance.now();

  public record(input: EventInput): GameEvent {
    const elapsedMs = Math.max(0, Math.round(performance.now() - this.sessionStartedAt));
    const event: GameEvent = {
      v: 1,
      event_id: `e-${this.nextEventNumber}`,
      time_ms: Math.max(elapsedMs, this.lastTimeMs + 1),
      phase_id: input.phase_id,
      type: input.type,
      actor: actorFor(input.type),
      ...(input.drawing_id ? { drawing_id: input.drawing_id } : {}),
      ...(input.stroke_id ? { stroke_id: input.stroke_id } : {}),
      payload: input.payload ? { ...input.payload } : {},
    };
    this.events.push(event);
    this.nextEventNumber += 1;
    this.lastTimeMs = event.time_ms;
    return { ...event, payload: { ...event.payload } };
  }

  public getEvents(): readonly GameEvent[] {
    return this.events.map((event) => ({ ...event, payload: { ...event.payload } }));
  }

  public exportJsonl(): string {
    return this.events.map((event) => JSON.stringify(event)).join("\n");
  }
}
