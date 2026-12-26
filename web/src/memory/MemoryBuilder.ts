import type { DrawingObject, GameEvent, Memory, Stroke } from "../shared/contracts.js";
import { RELATION_LABELS, motifLabel } from "../game/ReactionPolicy.js";
import type { MotifRelation } from "../character/motifs/types.js";

const CHARACTER_ACTIVITY_TYPES = new Set(["CHARACTER_USED_DRAWING", "CHARACTER_TRIED_DRAWING", "CHARACTER_SAVED_DRAWING", "CHARACTER_GAVE_DRAWING"]);
const PLAYER_RESPONSE_TYPES = new Set(["PLAYER_ACCEPTED_CHARACTER_DRAWING", "PLAYER_MOVED_DRAWING", "PLAYER_SCALED_DRAWING", "PLAYER_ADDED_STROKE"]);

function relatedEvents(drawing: DrawingObject, events: readonly GameEvent[]): GameEvent[] {
  return events.filter((event) => event.drawing_id === drawing.drawing_id);
}

function hasBothOwners(drawing: DrawingObject, strokes: readonly Stroke[]): boolean {
  const owners = new Set(strokes.filter((stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible").map((stroke) => stroke.owner));
  return owners.has("player") && owners.has("character");
}

/** Extracts motif/relation/recipe from the first related event that carries them (payload-only addition). */
export function memoryMotifFromEvents(events: readonly GameEvent[]): { motif: string; relation?: MotifRelation; recipe?: string } | null {
  for (const event of events) {
    const motif = event.payload.motif;
    if (typeof motif !== "string" || motif.length === 0) continue;
    const relation = typeof event.payload.relation === "string" ? (event.payload.relation as MotifRelation) : undefined;
    const recipe = typeof event.payload.recipe === "string" ? event.payload.recipe : undefined;
    return { motif, relation, recipe };
  }
  return null;
}

/** Looks up the motif carried by a memory's evidence events (used by CHARACTER_RECALL echo). */
export function memoryMotif(memory: Memory, events: readonly GameEvent[]): { motif: string; relation?: MotifRelation; recipe?: string } | null {
  const evidence = events.filter((event) => memory.evidence_event_ids.includes(event.event_id));
  return memoryMotifFromEvents(evidence);
}

function scoreMemory(drawing: DrawingObject, strokes: readonly Stroke[], related: readonly GameEvent[], recalled: boolean): number {
  let score = related.some((event) => ["CHARACTER_USED_DRAWING", "CHARACTER_SAVED_DRAWING", "CHARACTER_GAVE_DRAWING"].includes(event.type)) ? 3 : 0;
  const characterIndex = related.findIndex((event) => CHARACTER_ACTIVITY_TYPES.has(event.type));
  const laterPlayerEvents = related.filter((event, index) => index > characterIndex && event.actor === "player");
  if (laterPlayerEvents.some((event) => event.type === "PLAYER_ACCEPTED_CHARACTER_DRAWING")) score += 3;
  if (hasBothOwners(drawing, strokes) && laterPlayerEvents.some((event) => event.type === "PLAYER_ADDED_STROKE")) score += 2;
  if (laterPlayerEvents.some((event) => ["PLAYER_MOVED_DRAWING", "PLAYER_SCALED_DRAWING", "PLAYER_ADDED_STROKE"].includes(event.type))) score += 2;
  if (related.some((event) => event.type === "PLAYER_MOVED_DRAWING" && drawing.owner === "character")) score += 1;
  if (related.some((event) => event.type === "PLAYER_REMOVED_CHARACTER_DRAWING" || event.type === "PLAYER_HIDDEN_DRAWING")) score -= 2;
  if (recalled) score -= 1;
  return score;
}

export class MemoryBuilder {
  public build(drawings: readonly DrawingObject[], strokes: readonly Stroke[], events: readonly GameEvent[], recalledMemoryIds: ReadonlySet<string> = new Set()): Memory[] {
    const memories: Memory[] = [];
    for (const drawing of drawings) {
      const related = relatedEvents(drawing, events);
      const characterEvent = related.find((event) => CHARACTER_ACTIVITY_TYPES.has(event.type));
      if (!characterEvent) continue;
      const evidence = related.filter((event) => event.actor !== "system");
      const memoryId = `m-${memories.length + 1}`;
      const recalled = recalledMemoryIds.has(memoryId);
      const playerResponse = related.find((event, index) => index > related.indexOf(characterEvent) && event.actor === "player" && PLAYER_RESPONSE_TYPES.has(event.type));
      const both = hasBothOwners(drawing, strokes);
      const score = scoreMemory(drawing, strokes, related, recalled);
      const motif = memoryMotifFromEvents(related);
      const label = motif ? motifLabel(motif.motif) : null;
      const relationLabel = motif?.relation ? RELATION_LABELS[motif.relation] ?? "旁边" : "";
      const interpretation = motif && label
        ? `小家伙看见了这幅画，想用${label}（${motif.motif}）回应。`
        : characterEvent.type === "CHARACTER_TRIED_DRAWING" ? "小家伙用自己的方式试着理解这幅画。" : "小家伙注意到了这幅画。";
      const outcome = motif && label
        ? `它曾画过${label}（${motif.motif}），放在你的画${relationLabel}。${both ? "双方的笔迹留在了同一幅画里。" : playerResponse ? "玩家回应了小家伙留下的画。" : "小家伙留下了对这幅画的尝试。"}`
        : both ? "双方的笔迹留在了同一幅画里。" : playerResponse ? "玩家回应了小家伙留下的画。" : "小家伙留下了对这幅画的尝试。";
      memories.push({
        v: 1,
        memory_id: memoryId,
        drawing_id: drawing.drawing_id,
        phase_origin: characterEvent.phase_id,
        character_interpretation: interpretation,
        character_action: characterEvent.type,
        player_response: playerResponse ? "玩家在小家伙回应后处理了这幅画。" : "玩家暂时没有明确回应。",
        outcome,
        evidence_event_ids: evidence.map((event) => event.event_id),
        candidate_for_recall: score > 0 && drawing.visibility === "visible",
        score,
        recalled,
      });
    }
    return memories;
  }
}
