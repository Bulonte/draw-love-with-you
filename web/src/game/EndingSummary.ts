import type { GameEvent } from "../shared/contracts.js";
import { motifLabel } from "./ReactionPolicy.js";

/**
 * Ending keyword summary: picks 2-3 short phrases that are directly backed by real recorded events.
 * It never mentions something the player did not do (no inferred intent, no invented drawing).
 */
export function endingSummary(events: readonly GameEvent[]): string[] {
  const phrases: string[] = [];
  const add = (phrase: string): void => {
    if (!phrases.includes(phrase) && phrases.length < 3) phrases.push(phrase);
  };
  const characterDrawingIds = new Set<string>();
  const gaveMotifs = new Set<string>();
  for (const event of events) {
    if (event.type === "CHARACTER_GAVE_DRAWING" || event.type === "CHARACTER_TRIED_DRAWING") {
      if (event.drawing_id) characterDrawingIds.add(event.drawing_id);
    }
    if (event.type === "CHARACTER_GAVE_DRAWING" && typeof event.payload.motif === "string") gaveMotifs.add(event.payload.motif);
  }
  for (const event of events) {
    switch (event.type) {
      case "PLAYER_SUBMITTED_DRAWING":
        add("你画了一张画");
        break;
      case "PLAYER_ADDED_STROKE":
        if (event.drawing_id && characterDrawingIds.has(event.drawing_id)) add("你在小家伙的画上补了一笔");
        break;
      case "PLAYER_ACCEPTED_CHARACTER_DRAWING":
        add("你留下了小家伙的画");
        break;
      case "PLAYER_MOVED_DRAWING":
      case "PLAYER_SCALED_DRAWING":
        if (event.drawing_id && characterDrawingIds.has(event.drawing_id)) add("你把小家伙的画挪了挪");
        break;
      case "PLAYER_REMOVED_CHARACTER_DRAWING":
      case "PLAYER_HIDDEN_DRAWING":
        add("你把小家伙的画暂时收了起来");
        break;
      case "PLAYER_RESTORED_DRAWING":
        add("你又把画找了回来");
        break;
      case "PLAYER_DECLINED_CHARACTER_DRAWING":
        add("你说先放在这里");
        break;
      default:
        break;
    }
  }
  for (const motif of gaveMotifs) add(`小家伙送过你${motifLabel(motif)}`);
  return phrases.slice(0, 3);
}

export function endingSummarySentence(events: readonly GameEvent[]): string {
  const phrases = endingSummary(events);
  return phrases.length > 0 ? `${phrases.join("，")}。` : "我们一起在纸上留下了一些线条。";
}
