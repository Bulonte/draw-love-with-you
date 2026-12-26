import { describe, expect, it } from "vitest";
import { MemoryBuilder } from "./MemoryBuilder.js";
import { MemorySelector } from "./MemorySelector.js";
import type { DrawingObject, GameEvent, Stroke } from "../shared/contracts.js";

const drawing: DrawingObject = {
  v: 1, drawing_id: "drawing-1", owner: "character", stroke_ids: ["player-stroke", "character-stroke"],
  bounds: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, created_at_ms: 0, last_modified_at_ms: 10,
  semantic_candidates: [], transform: { x: 0, y: 0, scale: 1, rotation: 0 }, visibility: "visible", revision: 2,
};
const strokes: Stroke[] = [
  { v: 1, stroke_id: "character-stroke", session_id: "run-001", owner: "character", layer_id: "character-main", created_at_ms: 1, color: "blue-gray", width: 0.004, points: [{ x: 0.2, y: 0.2, t: 0 }], group_id: "drawing-1", visibility: "visible", revision: 1 },
  { v: 1, stroke_id: "player-stroke", session_id: "run-001", owner: "player", layer_id: "player-main", created_at_ms: 2, color: "graphite-dark", width: 0.004, points: [{ x: 0.3, y: 0.3, t: 0 }], group_id: "drawing-1", visibility: "visible", revision: 2 },
];
function event(type: GameEvent["type"], actor: GameEvent["actor"] = type.startsWith("PLAYER_") ? "player" : "character"): GameEvent {
  return { v: 1, event_id: `${type}-1`, time_ms: 1, phase_id: "CO_CREATION", type, actor, drawing_id: "drawing-1", payload: {} };
}

describe("MemoryBuilder", () => {
  it("builds recall only from real character activity and visible strokes", () => {
    const events = [event("CHARACTER_TRIED_DRAWING"), event("PLAYER_ADDED_STROKE")];
    const memory = new MemoryBuilder().build([drawing], strokes, events)[0];
    expect(memory).toMatchObject({ drawing_id: "drawing-1", candidate_for_recall: true });
    expect(memory?.evidence_event_ids).toEqual(events.map(item => item.event_id));
  });

  it("removes hidden drawings from recall candidates and shared outcome", () => {
    const hidden = { ...drawing, visibility: "hidden" as const };
    const hiddenStrokes = strokes.map(stroke => ({ ...stroke, visibility: "hidden" as const }));
    const events = [event("CHARACTER_TRIED_DRAWING"), event("PLAYER_REMOVED_CHARACTER_DRAWING")];
    const memory = new MemoryBuilder().build([hidden], hiddenStrokes, events)[0];
    expect(memory?.candidate_for_recall).toBe(false);
    expect(memory?.outcome).toContain("小家伙留下了对这幅画的尝试");
    expect(new MemorySelector().select([memory!], events)).toBeNull();
  });

  it("returns no fabricated memory when there is no character evidence", () => {
    const events = [event("PLAYER_DECLINED_CHARACTER_DRAWING", "player")];
    expect(new MemoryBuilder().build([drawing], strokes, events)).toEqual([]);
  });
});
