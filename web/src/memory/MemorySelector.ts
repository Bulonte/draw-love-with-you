import type { GameEvent, Memory } from "../shared/contracts.js";

function latestEvidenceTime(memory: Memory, eventsById: ReadonlyMap<string, GameEvent>): number {
  const lastEvidenceId = memory.evidence_event_ids[memory.evidence_event_ids.length - 1];
  return lastEvidenceId ? eventsById.get(lastEvidenceId)?.time_ms ?? -1 : -1;
}

export class MemorySelector {
  public select(memories: readonly Memory[], events: readonly GameEvent[]): Memory | null {
    const eventsById = new Map(events.map((event) => [event.event_id, event]));
    const candidates = memories
      .filter((memory) => memory.candidate_for_recall)
      .slice()
      .sort((left, right) => {
        const scoreDifference = right.score - left.score;
        if (scoreDifference !== 0) return scoreDifference;
        return latestEvidenceTime(right, eventsById) - latestEvidenceTime(left, eventsById);
      });
    return candidates[0] ?? null;
  }
}
