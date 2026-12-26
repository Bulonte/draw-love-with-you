import type { CharacterActionId, Emotion, GameEvent, PhaseId } from "../shared/contracts.js";
import { MOTIF_DEFS } from "../character/motifs/index.js";
import type { MotifRelation } from "../character/motifs/types.js";

/** Reaction decisions are the only vocabulary the AI director may pick from. */
export const REACTION_DECISION_KINDS = ["add_detail", "relay", "echo", "offer", "hesitate", "refuse"] as const;
export type ReactionDecisionKind = (typeof REACTION_DECISION_KINDS)[number];

export const REACTION_RECIPE_IDS = [
  "reaction.add_detail",
  "reaction.relay",
  "reaction.echo",
  "reaction.offer",
  "reaction.hesitate",
  "reaction.refuse",
] as const;
export type ReactionRecipeId = (typeof REACTION_RECIPE_IDS)[number];

export type ReactionDecisionSource = "live" | "local_rule" | "fallback";

export interface ReactionDecision {
  v: 1;
  request_id: string;
  session_id: string;
  phase_id: PhaseId;
  drawing_id: string;
  revision: number;
  decision: ReactionDecisionKind;
  motif: string;
  relation: MotifRelation;
  emotion: Emotion;
  pause_ms: number;
  recipe: ReactionRecipeId;
  evidence_event_ids: string[];
  mode?: "live" | "demo";
  fallback?: boolean;
  source?: ReactionDecisionSource;
}

export interface PhaseBaseline {
  readonly defaultEmotion: Emotion;
  readonly allowedEmotions: readonly Emotion[];
  readonly allowedDecisions: readonly ReactionDecisionKind[];
  readonly defaultRecipe: ReactionRecipeId;
  readonly defaultActions: readonly CharacterActionId[];
}

/** §14.1 stage baseline: the program pre-computes candidates; the AI can only pick inside them. */
export const PHASE_BASELINES: Partial<Record<PhaseId, PhaseBaseline>> = {
  MEET: {
    defaultEmotion: "curious",
    allowedEmotions: ["curious"],
    allowedDecisions: ["hesitate", "add_detail"],
    defaultRecipe: "reaction.hesitate",
    defaultActions: ["LOOK_AT_POINTER", "TILT_HEAD", "WAIT_FOR_PLAYER"],
  },
  IDENTITY: {
    defaultEmotion: "curious",
    allowedEmotions: ["curious"],
    allowedDecisions: ["add_detail", "hesitate", "relay"],
    defaultRecipe: "reaction.add_detail",
    defaultActions: ["INVITE_PLAYER", "LOOK_AT_DRAWING", "HESITATE"],
  },
  GIFT_MISUNDERSTANDING: {
    defaultEmotion: "curious",
    allowedEmotions: ["curious", "hesitant"],
    allowedDecisions: ["relay", "add_detail", "hesitate"],
    defaultRecipe: "reaction.relay",
    defaultActions: ["HESITATE", "APPROACH_DRAWING", "DRAW_ON_OWN_LAYER"],
  },
  CHARACTER_HABIT: {
    defaultEmotion: "happy",
    allowedEmotions: ["happy"],
    allowedDecisions: ["offer", "hesitate"],
    defaultRecipe: "reaction.offer",
    defaultActions: ["HAPPY_SMALL", "DRAW_ON_OWN_LAYER", "WAIT_FOR_PLAYER"],
  },
  CO_CREATION: {
    defaultEmotion: "curious",
    allowedEmotions: ["curious"],
    allowedDecisions: ["relay", "offer", "hesitate"],
    defaultRecipe: "reaction.relay",
    defaultActions: ["INVITE_PLAYER", "DRAW_ON_OWN_LAYER", "PUSH_DRAWING_TO_PLAYER"],
  },
  FREE_PAUSE: {
    defaultEmotion: "neutral",
    allowedEmotions: ["neutral"],
    allowedDecisions: ["hesitate", "offer"],
    defaultRecipe: "reaction.hesitate",
    defaultActions: ["SIT_WITH_PLAYER"],
  },
  CHARACTER_RECALL: {
    defaultEmotion: "happy",
    allowedEmotions: ["happy"],
    allowedDecisions: ["echo", "hesitate"],
    defaultRecipe: "reaction.echo",
    defaultActions: ["LOOK_AT_DRAWING", "PICK_UP_DRAWING", "DRAW_ON_OWN_LAYER"],
  },
  PLAYER_MOMENT: {
    defaultEmotion: "neutral",
    allowedEmotions: ["neutral"],
    allowedDecisions: ["hesitate", "offer"],
    defaultRecipe: "reaction.hesitate",
    defaultActions: ["WAIT_FOR_PLAYER"],
  },
  ENDING: {
    defaultEmotion: "happy",
    allowedEmotions: ["happy"],
    allowedDecisions: ["offer"],
    defaultRecipe: "reaction.offer",
    defaultActions: ["HAPPY_SMALL", "SIT_WITH_PLAYER"],
  },
};

export const RECIPE_BY_DECISION: Record<ReactionDecisionKind, ReactionRecipeId> = {
  add_detail: "reaction.add_detail",
  relay: "reaction.relay",
  echo: "reaction.echo",
  offer: "reaction.offer",
  hesitate: "reaction.hesitate",
  refuse: "reaction.refuse",
};

export const MOTIF_LABELS: Record<string, string> = {
  smoke: "一缕烟", cloud: "一朵云", sun: "一个小太阳", moon: "一弯月亮", star: "一颗星星", rain: "几滴雨",
  grass: "一小丛草", flower: "一朵花", tree: "一棵小树", bush: "一丛灌木", path: "一条小路", car: "一辆小车",
  house: "一座小房子", window: "一扇小窗", door: "一扇小门", hat: "一顶帽子", band: "一条带子", cat: "一只小猫",
  bird: "一只小鸟", fish: "一条小鱼", butterfly: "一只蝴蝶", balloon: "一只气球", heart: "一颗小心", "question-mark": "一个小问号",
};

export const RELATION_LABELS: Record<MotifRelation, string> = {
  above: "上方", below: "下方", left: "旁边", right: "旁边", inside: "里面", on: "上面",
};

export function motifLabel(motif: string): string {
  return MOTIF_LABELS[motif] ?? "一点小东西";
}

/** Motifs reserved for the ending highlight and never drawn as preference. */
export const PREFERENCE_EXCLUDED_MOTIFS: readonly string[] = ["smoke", "rain", "path", "band", "question-mark", "heart"];

function hashUnit(seed: number, salt: number): number {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 0xffffffff;
}

/** Deterministically draws one primary and one secondary preference motif per session. */
export function choosePreferenceMotifs(sessionSeed: number): { primary: string; secondary: string } {
  const pool = MOTIF_DEFS.map((def) => def.id).filter((id) => !PREFERENCE_EXCLUDED_MOTIFS.includes(id));
  const safePool = pool.length >= 2 ? pool : ["flower", "star"];
  const primaryIndex = Math.floor(hashUnit(sessionSeed, 0) * safePool.length) % safePool.length;
  const primary = safePool[primaryIndex]!;
  const remaining = safePool.filter((id) => id !== primary);
  const secondaryIndex = Math.floor(hashUnit(sessionSeed, 1) * remaining.length) % remaining.length;
  return { primary, secondary: remaining[secondaryIndex] ?? primary };
}

/** Events that happened after the latest PHASE_ENTERED of the given phase. */
export function currentPhaseEvents(phase: PhaseId, events: readonly GameEvent[]): GameEvent[] {
  const phaseEvents = events.filter((event) => event.phase_id === phase);
  let start = -1;
  for (let index = 0; index < phaseEvents.length; index += 1) {
    if (phaseEvents[index]!.type === "PHASE_ENTERED") start = index;
  }
  return start >= 0 ? phaseEvents.slice(start) : phaseEvents;
}

function characterDrawingIds(events: readonly GameEvent[]): Set<string> {
  const ids = new Set<string>();
  for (const event of events) {
    if (!event.drawing_id || event.actor !== "character") continue;
    if (event.type === "CHARACTER_TRIED_DRAWING" || event.type === "CHARACTER_USED_DRAWING" || event.type === "CHARACTER_SAVED_DRAWING" || event.type === "CHARACTER_GAVE_DRAWING") {
      ids.add(event.drawing_id);
    }
  }
  return ids;
}

/** §14.1 emotion baseline: derived only from observable events in the current phase. */
export function deriveEmotionBaseline(phase: PhaseId, events: readonly GameEvent[]): Emotion {
  const baseline = PHASE_BASELINES[phase];
  if (!baseline) return "neutral";
  const scoped = currentPhaseEvents(phase, events);
  const characterDrawings = characterDrawingIds(events);
  for (let index = scoped.length - 1; index >= 0; index -= 1) {
    const event = scoped[index]!;
    if (event.type === "PLAYER_ACCEPTED_CHARACTER_DRAWING") return "happy";
    if (event.type === "PLAYER_ADDED_STROKE" && event.drawing_id && characterDrawings.has(event.drawing_id)) return "happy";
    if (event.type === "PLAYER_RESTORED_DRAWING") return "happy";
    if (event.type === "PLAYER_REMOVED_CHARACTER_DRAWING" || event.type === "PLAYER_HIDDEN_DRAWING") return "sad";
    if (event.type === "PLAYER_DECLINED_CHARACTER_DRAWING") return "hesitant";
  }
  return baseline.defaultEmotion;
}

/** The emotion set the model may choose inside; a sad baseline narrows the set. */
export function allowedEmotions(phase: PhaseId, events: readonly GameEvent[]): Emotion[] {
  const baseline = PHASE_BASELINES[phase];
  if (!baseline) return [];
  const derived = deriveEmotionBaseline(phase, events);
  if (derived === "sad") return ["sad", "hesitant", "neutral"];
  if (derived === "hesitant") return ["hesitant", "curious", "neutral"];
  return [...new Set<Emotion>([derived, ...baseline.allowedEmotions])];
}

export function allowedDecisions(phase: PhaseId): ReactionDecisionKind[] {
  return [...(PHASE_BASELINES[phase]?.allowedDecisions ?? [])];
}

export function allowedRecipes(phase: PhaseId): ReactionRecipeId[] {
  const baseline = PHASE_BASELINES[phase];
  if (!baseline) return [];
  const recipes = baseline.allowedDecisions.map((decision) => RECIPE_BY_DECISION[decision]);
  if (!recipes.includes(baseline.defaultRecipe)) recipes.unshift(baseline.defaultRecipe);
  return [...new Set(recipes)];
}

export interface SharedExperienceBreakdown {
  total: number;
  submitted: number;
  accepted: number;
  addedStrokeOnCharacter: number;
  movedOrScaledCharacter: number;
  removedOrHidden: number;
  silentAdvance: number;
}

function capped(value: number, max: number): number {
  return Math.min(max, value);
}

/** §14.4 observable shared-experience score; only used to pick the gift tier, never a gate. */
export function sharedExperienceBreakdown(events: readonly GameEvent[]): SharedExperienceBreakdown {
  const characterDrawings = characterDrawingIds(events);
  let submitted = 0;
  let accepted = 0;
  let addedStrokeOnCharacter = 0;
  let movedOrScaledCharacter = 0;
  let removedOrHidden = 0;
  let silentAdvance = 0;
  const submittedByPhase = new Map<PhaseId, boolean>();
  for (const event of events) {
    switch (event.type) {
      case "PLAYER_SUBMITTED_DRAWING":
        submitted += 1;
        submittedByPhase.set(event.phase_id, true);
        break;
      case "PLAYER_ACCEPTED_CHARACTER_DRAWING":
        accepted += 2;
        break;
      case "PLAYER_ADDED_STROKE":
        if (event.drawing_id && characterDrawings.has(event.drawing_id)) addedStrokeOnCharacter += 2;
        break;
      case "PLAYER_MOVED_DRAWING":
      case "PLAYER_SCALED_DRAWING":
        if (event.drawing_id && characterDrawings.has(event.drawing_id)) movedOrScaledCharacter += 1;
        break;
      case "PLAYER_REMOVED_CHARACTER_DRAWING":
      case "PLAYER_HIDDEN_DRAWING":
        removedOrHidden += 1;
        break;
      case "PHASE_COMPLETED":
        if (!submittedByPhase.get(event.phase_id)) silentAdvance += 1;
        break;
      default:
        break;
    }
  }
  const positive = capped(submitted, 3) + capped(accepted, 4) + capped(addedStrokeOnCharacter, 4) + capped(movedOrScaledCharacter, 2) + capped(silentAdvance, 2);
  const negative = capped(removedOrHidden, 2);
  return {
    total: Math.max(-2, positive - negative),
    submitted: capped(submitted, 3),
    accepted: capped(accepted, 4),
    addedStrokeOnCharacter: capped(addedStrokeOnCharacter, 4),
    movedOrScaledCharacter: capped(movedOrScaledCharacter, 2),
    removedOrHidden: negative,
    silentAdvance: capped(silentAdvance, 2),
  };
}

export function sharedExperience(events: readonly GameEvent[]): number {
  return sharedExperienceBreakdown(events).total;
}

export type GiftTier = "basic" | "preference";

/** §14.4 the score only selects which gift tier is offered; it never blocks the flow. */
export function giftTier(score: number): GiftTier {
  return score >= 6 ? "preference" : "basic";
}

export interface MotifCandidate {
  motif: string;
  relation: MotifRelation;
  decision: ReactionDecisionKind;
  score: number;
  weight: number;
  factors: {
    phasePrior: number;
    emotionPrior: number;
    affinity: number;
    familiarity: number;
    recentPenalty: number;
    evidenceBoost: number;
    bondFactor: number;
  };
}

export interface WeightedSampleInput {
  sessionSeed: number;
  turnIndex: number;
  phase: PhaseId;
  events: readonly GameEvent[];
  allowedDecisions: readonly ReactionDecisionKind[];
  preference: { primary: string; secondary: string };
}

function recentMotifs(events: readonly GameEvent[], window: number): string[] {
  const motifs: string[] = [];
  for (let index = events.length - 1; index >= 0 && motifs.length < window; index -= 1) {
    const motif = events[index]!.payload.motif;
    if (typeof motif === "string") motifs.push(motif);
  }
  return motifs;
}

/**
 * §14.2 deterministic weighted sampling. Weights only tune motif/relation preference inside the
 * legal relation whitelist: a motif whose relations do not contain the relation gets weight 0.
 */
export function weightedSampleCandidates(input: WeightedSampleInput): MotifCandidate[] {
  const baseline = PHASE_BASELINES[input.phase];
  if (!baseline || input.allowedDecisions.length === 0) return [];
  const experience = sharedExperience(input.events);
  const bondFactor = 0.8 + 0.05 * Math.max(-2, Math.min(8, experience));
  const recent = recentMotifs(input.events, 6);
  const recent2 = recent.slice(0, 2);
  const recent4 = recent.slice(0, 4);
  const motifUse = new Map<string, number>();
  for (const event of input.events) {
    const motif = event.payload.motif;
    if (typeof motif === "string") motifUse.set(motif, (motifUse.get(motif) ?? 0) + 1);
  }
  const scoped = currentPhaseEvents(input.phase, input.events);
  const evidenceBoost = scoped.some((event) => event.type === "PLAYER_SUBMITTED_DRAWING") ? 0.3 : 0;
  const candidates: MotifCandidate[] = [];
  for (const decision of input.allowedDecisions) {
    const decisionPrior = decision === baseline.allowedDecisions[0] ? 1 : 0.7;
    for (const def of MOTIF_DEFS) {
      if (def.id === "heart" && input.phase !== "ENDING") continue;
      const affinity = def.id === input.preference.primary ? 0.5 : def.id === input.preference.secondary ? 0.3 : 0;
      const familiarity = Math.min(0.6, 0.2 * (motifUse.get(def.id) ?? 0));
      const recentPenalty = recent2.includes(def.id) ? 0.8 : recent4.includes(def.id) ? 0.4 : 0;
      for (const relation of def.relations) {
        const phasePrior = decisionPrior;
        const emotionPrior = 1;
        const weight = phasePrior * emotionPrior * (1 + affinity) * (1 + familiarity) * (1 - recentPenalty) * (1 + evidenceBoost) * bondFactor;
        const score = Math.round(weight * 1000) / 1000;
        candidates.push({
          motif: def.id,
          relation,
          decision,
          score,
          weight,
          factors: { phasePrior, emotionPrior, affinity, familiarity, recentPenalty, evidenceBoost, bondFactor },
        });
      }
    }
  }
  return candidates.sort((left, right) => right.weight - left.weight || left.motif.localeCompare(right.motif) || left.relation.localeCompare(right.relation));
}

/** Deterministic weighted pick using hash(session_seed, turn_index); ties break on candidate order. */
export function weightedSample(candidates: readonly MotifCandidate[], sessionSeed: number, turnIndex: number): MotifCandidate | null {
  if (candidates.length === 0) return null;
  const total = candidates.reduce((sum, candidate) => sum + candidate.weight, 0);
  if (total <= 0) return null;
  let cursor = hashUnit(sessionSeed ^ Math.imul(turnIndex + 1, 0x45d9f3b), 7) * total;
  for (const candidate of candidates) {
    cursor -= candidate.weight;
    if (cursor <= 0) return candidate;
  }
  return candidates[candidates.length - 1] ?? null;
}

export interface ReactionContext {
  phase: PhaseId;
  sessionId: string;
  drawingId: string;
  revision: number;
  canvasRevision: number;
  turnIndex: number;
  preference: { primary: string; secondary: string };
  allowedDecisions: ReactionDecisionKind[];
  allowedRecipes: ReactionRecipeId[];
  allowedEmotions: Emotion[];
  allowedMotifs: string[];
  allowedRelations: MotifRelation[];
  allowedMotifRelations: Record<string, MotifRelation[]>;
  preferredMotif: string;
  evidenceEventIds: string[];
  memorySummary: string;
  drawingSummary: string;
  candidates: MotifCandidate[];
}

export interface BuildReactionContextInput {
  phase: PhaseId;
  sessionId?: string;
  drawingId: string;
  revision: number;
  canvasRevision: number;
  events: readonly GameEvent[];
  sessionSeed: number;
  preference?: { primary: string; secondary: string };
  drawingSummary?: string;
  memorySummary?: string;
  evidenceEventIds?: readonly string[];
}

/** The turn index counts player submissions inside the current phase instance. */
export function turnIndexFor(phase: PhaseId, events: readonly GameEvent[]): number {
  return currentPhaseEvents(phase, events).filter((event) => event.type === "PLAYER_SUBMITTED_DRAWING").length;
}

export function buildReactionContext(input: BuildReactionContextInput): ReactionContext {
  const preference = input.preference ?? choosePreferenceMotifs(input.sessionSeed);
  const decisions = allowedDecisions(input.phase);
  const allowedRelations = [...MOTIF_DEFS.reduce<Set<MotifRelation>>((set, def) => {
    for (const relation of def.relations) set.add(relation);
    return set;
  }, new Set())];
  const allowedMotifRelations: Record<string, MotifRelation[]> = {};
  for (const def of MOTIF_DEFS) allowedMotifRelations[def.id] = [...def.relations];
  const turnIndex = turnIndexFor(input.phase, input.events);
  const scoped = currentPhaseEvents(input.phase, input.events);
  const evidence = input.evidenceEventIds && input.evidenceEventIds.length > 0
    ? [...input.evidenceEventIds]
    : scoped.filter((event) => event.actor === "player").slice(-12).map((event) => event.event_id);
  const fallbackEvidence = evidence.length > 0 ? evidence : scoped.slice(-12).map((event) => event.event_id);
  const candidates = weightedSampleCandidates({ sessionSeed: input.sessionSeed, turnIndex, phase: input.phase, events: input.events, allowedDecisions: decisions, preference });
  return {
    phase: input.phase,
    sessionId: input.sessionId ?? "run-1",
    drawingId: input.drawingId,
    revision: input.revision,
    canvasRevision: input.canvasRevision,
    turnIndex,
    preference,
    allowedDecisions: decisions,
    allowedRecipes: allowedRecipes(input.phase),
    allowedEmotions: allowedEmotions(input.phase, input.events),
    allowedMotifs: MOTIF_DEFS.map((def) => def.id),
    allowedRelations,
    allowedMotifRelations,
    preferredMotif: preference.primary,
    evidenceEventIds: fallbackEvidence.slice(-12),
    memorySummary: input.memorySummary ?? "",
    drawingSummary: input.drawingSummary ?? "",
    candidates,
  };
}

