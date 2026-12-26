import { PHASE_IDS, type GameEvent, type PhaseId } from "../shared/contracts.js";

export type EvaluationState = "pending" | "ready" | "deferred" | "blocked";
export interface PhaseSnapshot {
  readonly phase: PhaseId;
  readonly phaseInstanceId: number;
  readonly playerDrawing: boolean;
  readonly characterBusy: boolean;
  readonly events: readonly GameEvent[];
  readonly nextPhase: PhaseId | null;
}
export interface PhaseEvaluation { state: EvaluationState; reason: string; evidenceEventIds: string[]; }
export interface TransitionProposal { from: PhaseId; to: PhaseId; phaseInstanceId: number; reason: string; evidenceEventIds: string[]; }

export function expectedNextPhase(phase: PhaseId): PhaseId | null {
  return PHASE_IDS[PHASE_IDS.indexOf(phase) + 1] ?? null;
}

function evidenceFor(phase: PhaseId, events: readonly GameEvent[]): GameEvent[] {
  const completed = (event: GameEvent): boolean => event.type === "CHARACTER_ACTION_RESOLVED" && event.payload.result === "completed";
  const single = (event?: GameEvent): GameEvent[] => event ? [event] : [];
  switch (phase) {
    case "BOOT": return single(events.find(e => e.type === "PHASE_ENTERED"));
    case "ENDING": return single(events.find(e => e.type === "PLAYER_ENDED_SESSION"));
    case "DONE": return [];
    case "MEET": return single(events.find(e => completed(e) && e.payload.action === "LOOK_AT_POINTER"));
    case "CHARACTER_HABIT": return single(events.find(e => completed(e) && e.payload.action === "HESITATE"));
    case "CHARACTER_RECALL": return single(events.find(e => completed(e) && ["LOOK_AT_DRAWING", "SIT_WITH_PLAYER"].includes(String(e.payload.action))));
    case "PLAYER_MOMENT": return single(events.find(e => completed(e) && e.payload.action === "SIT_WITH_PLAYER"));
  }

  // Only a response after the latest input can close this round. An invitation is not a response.
  const latest = [...events].reverse().find(e => e.type === "PLAYER_SUBMITTED_DRAWING" || e.type === "PLAYER_DECLINED_CHARACTER_DRAWING" || e.type === "PLAYER_STARTED_DRAWING" ||
    e.type === "PLAYER_UNDONE_STROKE" || (phase === "FREE_PAUSE" && e.type === "CHARACTER_INVITED_PLAYER" && e.payload.response === "accepted"));
  const after = latest ? events.slice(events.indexOf(latest) + 1) : events;
  const company = after.find(e => completed(e) && e.payload.action === "SIT_WITH_PLAYER");
  if (phase === "FREE_PAUSE" && latest?.type === "CHARACTER_INVITED_PLAYER") return company ? [latest, company] : [];
  const invitation = events.find(e => e.type === "CHARACTER_INVITED_PLAYER");
  if (phase === "CO_CREATION" && !invitation) return [];
  if (latest?.type === "PLAYER_DECLINED_CHARACTER_DRAWING" && ["GIFT_MISUNDERSTANDING", "CO_CREATION"].includes(phase)) {
    const invitationEvent = events.find(e => e.type === "CHARACTER_INVITED_PLAYER");
    if (phase === "CO_CREATION" && !invitationEvent) return [];
    return [...(invitationEvent ? [invitationEvent] : []), latest];
  }
  if (latest?.type !== "PLAYER_SUBMITTED_DRAWING") {
    if (phase !== "IDENTITY" || !company) return [];
    const invite = events.find(e => completed(e) && e.payload.action === "INVITE_PLAYER");
    return invite && events.indexOf(invite) < events.indexOf(company) ? [invite, company] : [];
  }
  const response = after.find(e => completed(e) && (
    (e.payload.action === "TRY_USE_DRAWING" && latest.drawing_id &&
      e.drawing_id === latest.drawing_id && typeof latest.payload.revision === "number" && e.payload.revision === latest.payload.revision) ||
    (phase === "IDENTITY" && ["WAIT_FOR_PLAYER", "SIT_WITH_PLAYER"].includes(String(e.payload.action)))
  ));
  const finish = response ?? (phase === "IDENTITY" && after.some(e => e.type === "CHARACTER_ACTION_RESOLVED" &&
    e.payload.action === "TRY_USE_DRAWING" && e.payload.result === "failed" && e.drawing_id === latest.drawing_id &&
    e.payload.revision === latest.payload.revision && company && after.indexOf(e) < after.indexOf(company)) ? company : undefined);
  if (!finish) return [];
  return phase === "CO_CREATION" && invitation ? [invitation, latest, finish] : [latest, finish];
}

export class PhaseCompletionEvaluator {
  public evaluate(snapshot: PhaseSnapshot): PhaseEvaluation {
    if (snapshot.phase === "DONE" || snapshot.nextPhase !== expectedNextPhase(snapshot.phase)) {
      return { state: "blocked", reason: snapshot.phase === "DONE" ? "terminal_phase" : "illegal_target", evidenceEventIds: [] };
    }
    const current = snapshot.events.filter(e => e.phase_id === snapshot.phase);
    const start = current.map(e => e.type).lastIndexOf("PHASE_ENTERED");
    const evidenceEventIds = evidenceFor(snapshot.phase, current.slice(Math.max(0, start))).map(e => e.event_id);
    if (snapshot.playerDrawing || snapshot.characterBusy) {
      return { state: "deferred", reason: snapshot.playerDrawing ? "player_drawing" : "character_action_running", evidenceEventIds };
    }
    return evidenceEventIds.length ? { state: "ready", reason: "local_phase_rule_satisfied", evidenceEventIds }
      : { state: "pending", reason: "required_local_evidence_missing", evidenceEventIds };
  }
}

export class RuleBasedTransitionPolicy {
  public propose(snapshot: PhaseSnapshot, evaluation: PhaseEvaluation): TransitionProposal | null {
    if (evaluation.state !== "ready" || !snapshot.nextPhase || snapshot.nextPhase !== expectedNextPhase(snapshot.phase)) return null;
    return { from: snapshot.phase, to: snapshot.nextPhase, phaseInstanceId: snapshot.phaseInstanceId, reason: evaluation.reason, evidenceEventIds: [...evaluation.evidenceEventIds] };
  }
}
