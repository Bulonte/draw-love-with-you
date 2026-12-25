import type { DrawingObject, GameEvent, Memory, Stroke } from "../shared/contracts.js";

const CHARACTER_USE_TYPES = new Set(["CHARACTER_USED_DRAWING"]);
const CHARACTER_ACTIVITY_TYPES = new Set([
  ...CHARACTER_USE_TYPES,
  "CHARACTER_TRIED_DRAWING",
  "CHARACTER_SAVED_DRAWING",
]);
const PLAYER_RESPONSE_TYPES = new Set([
  "PLAYER_ACCEPTED_CHARACTER_DRAWING",
  "PLAYER_CORRECTED_INTERPRETATION",
  "PLAYER_MOVED_DRAWING",
  "PLAYER_SCALED_DRAWING",
]);

function eventBelongsToDrawing(event: GameEvent, drawing: DrawingObject): boolean {
  return event.drawing_id === drawing.drawing_id;
}

function hasBothOwnersOnDrawing(drawing: DrawingObject, strokes: readonly Stroke[]): boolean {
  const owners = new Set(
    strokes
      .filter((stroke) => stroke.group_id === drawing.drawing_id)
      .map((stroke) => stroke.owner),
  );
  return owners.has("player") && owners.has("character");
}

function scoreEvents(
  drawing: DrawingObject,
  events: readonly GameEvent[],
  hasBothOwners: boolean,
): number {
  const related = events.filter((event) => eventBelongsToDrawing(event, drawing));
  const firstCharacterActivity = related.findIndex((event) => CHARACTER_ACTIVITY_TYPES.has(event.type));
  const characterUsed = related.some((event) => CHARACTER_USE_TYPES.has(event.type));
  const hasPlayerResponse = related.some(
    (event, index) => index > firstCharacterActivity && event.actor === "player" && PLAYER_RESPONSE_TYPES.has(event.type),
  );
  const hasLaterModification = related.some(
    (event, index) => index > firstCharacterActivity && event.actor === "player" &&
      (event.type === "PLAYER_ADDED_STROKE" || event.type === "PLAYER_MOVED_DRAWING" || event.type === "PLAYER_SCALED_DRAWING"),
  );
  const playerAddedAfterCharacter = related.some(
    (event, index) => index > firstCharacterActivity && event.actor === "player" && event.type === "PLAYER_ADDED_STROKE",
  );
  const wasRemoved = related.some(
    (event) => event.type === "PLAYER_REMOVED_CHARACTER_DRAWING" || event.type === "PLAYER_HIDDEN_DRAWING",
  );
  let score = characterUsed ? 3 : 0;
  if (hasPlayerResponse) score += 3;
  if (hasBothOwners && playerAddedAfterCharacter) score += 2;
  if (hasLaterModification) score += 2;
  if (related.some((event) => event.type === "PLAYER_MOVED_DRAWING" && drawing.owner === "character")) score += 1;
  if (wasRemoved) score -= 2;
  return score;
}

export class MemoryBuilder {
  public build(
    drawings: readonly DrawingObject[],
    strokes: readonly Stroke[],
    events: readonly GameEvent[],
    recalledMemoryIds: ReadonlySet<string> = new Set(),
  ): Memory[] {
    const memories: Memory[] = [];
    for (const drawing of drawings) {
      const related = events.filter((event) => eventBelongsToDrawing(event, drawing));
      if (!related.some((event) => CHARACTER_ACTIVITY_TYPES.has(event.type))) continue;
      const evidence = related.filter((event) => event.actor !== "system");
      if (evidence.length === 0) continue;
      const memoryId = `m-${memories.length + 1}`;
      const recalled = recalledMemoryIds.has(memoryId);
      const characterAction = related.find((event) => CHARACTER_ACTIVITY_TYPES.has(event.type))?.type ?? "";
      const playerResponse = related.find((event) => event.actor === "player" && PLAYER_RESPONSE_TYPES.has(event.type))?.type ?? "";
      const hasBothOwners = hasBothOwnersOnDrawing(drawing, strokes);
      const characterUsed = related.some((event) => CHARACTER_USE_TYPES.has(event.type));
      const outcome = hasBothOwners ? "双方的笔迹留在了同一幅画里。" : characterUsed ? "小家伙把这幅画当成了回应。" : "小家伙留下了对这幅画的尝试。";
      memories.push({
        v: 1,
        memory_id: memoryId,
        drawing_id: drawing.drawing_id,
        phase_origin: evidence[0].phase_id,
        character_interpretation: characterAction === "CHARACTER_TRIED_DRAWING" ? "小家伙用自己的方式试着理解这幅画。" : "小家伙注意到了这幅画。",
        character_action: characterAction,
        player_response: playerResponse ? "玩家在小家伙回应后继续处理了这幅画。" : "玩家暂时没有明确回应。",
        outcome,
        evidence_event_ids: evidence.map((event) => event.event_id),
        candidate_for_recall: true,
        score: scoreEvents(drawing, events, hasBothOwnersOnDrawing(drawing, strokes)) - (recalled ? 1 : 0),
        recalled,
      });
    }
    return memories;
  }
}
