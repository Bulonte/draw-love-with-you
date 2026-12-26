import { describe, expect, it } from "vitest";
import type { GameEvent, PhaseId } from "../shared/contracts.js";
import {
  PHASE_BASELINES,
  RECIPE_BY_DECISION,
  allowedDecisions,
  allowedEmotions,
  allowedRecipes,
  buildReactionContext,
  choosePreferenceMotifs,
  deriveEmotionBaseline,
  giftTier,
  sharedExperience,
  sharedExperienceBreakdown,
  weightedSample,
  weightedSampleCandidates,
} from "./ReactionPolicy.js";

function event(type: GameEvent["type"], overrides: Partial<GameEvent> = {}): GameEvent {
  return {
    v: 1,
    event_id: overrides.event_id ?? `e-${Math.floor(Math.random() * 100000)}`,
    time_ms: 1,
    phase_id: overrides.phase_id ?? "IDENTITY",
    type,
    actor: type.startsWith("PLAYER_") ? "player" : type.startsWith("CHARACTER_") ? "character" : "system",
    payload: {},
    ...overrides,
  };
}

describe("ReactionPolicy baselines", () => {
  it("defines a baseline for every reacting phase and none for BOOT/DONE", () => {
    const reacting: PhaseId[] = ["MEET", "IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT", "CO_CREATION", "FREE_PAUSE", "CHARACTER_RECALL", "PLAYER_MOMENT", "ENDING"];
    for (const phase of reacting) {
      const baseline = PHASE_BASELINES[phase];
      expect(baseline, phase).toBeDefined();
      expect(baseline!.allowedDecisions.length).toBeGreaterThan(0);
      expect(baseline!.defaultActions.length).toBeGreaterThan(0);
      expect(baseline!.allowedDecisions).toContain(Object.keys(RECIPE_BY_DECISION).find((key) => RECIPE_BY_DECISION[key as keyof typeof RECIPE_BY_DECISION] === baseline!.defaultRecipe));
    }
    expect(PHASE_BASELINES.BOOT).toBeUndefined();
    expect(PHASE_BASELINES.DONE).toBeUndefined();
    expect(allowedDecisions("BOOT")).toEqual([]);
    expect(allowedRecipes("DONE")).toEqual([]);
  });

  it("derives emotion baseline from observable events in the current phase only", () => {
    const happyEvents = [event("PHASE_ENTERED", { phase_id: "CO_CREATION" }), event("PLAYER_ACCEPTED_CHARACTER_DRAWING", { phase_id: "CO_CREATION" })];
    expect(deriveEmotionBaseline("CO_CREATION", happyEvents)).toBe("happy");
    const sadEvents = [event("PHASE_ENTERED", { phase_id: "CO_CREATION" }), event("PLAYER_REMOVED_CHARACTER_DRAWING", { phase_id: "CO_CREATION" })];
    expect(deriveEmotionBaseline("CO_CREATION", sadEvents)).toBe("sad");
    expect(allowedEmotions("CO_CREATION", sadEvents)).toEqual(["sad", "hesitant", "neutral"]);
    const declined = [event("PHASE_ENTERED", { phase_id: "CO_CREATION" }), event("PLAYER_DECLINED_CHARACTER_DRAWING", { phase_id: "CO_CREATION" })];
    expect(deriveEmotionBaseline("CO_CREATION", declined)).toBe("hesitant");
    // Earlier phase acceptance must not leak into a fresh phase instance.
    const stale = [event("PLAYER_ACCEPTED_CHARACTER_DRAWING", { phase_id: "IDENTITY" }), event("PHASE_ENTERED", { phase_id: "IDENTITY" })];
    expect(deriveEmotionBaseline("IDENTITY", stale)).toBe("curious");
    expect(deriveEmotionBaseline("ENDING", [])).toBe("happy");
    expect(deriveEmotionBaseline("DONE", [])).toBe("neutral");
  });

  it("treats player strokes on a character drawing as a happy signal", () => {
    const events = [
      event("CHARACTER_TRIED_DRAWING", { phase_id: "CO_CREATION", drawing_id: "drawing-2" }),
      event("PLAYER_ADDED_STROKE", { phase_id: "CO_CREATION", drawing_id: "drawing-2" }),
    ];
    expect(deriveEmotionBaseline("CO_CREATION", events)).toBe("happy");
    const unrelated = [event("PLAYER_ADDED_STROKE", { phase_id: "CO_CREATION", drawing_id: "drawing-1" })];
    expect(deriveEmotionBaseline("CO_CREATION", unrelated)).toBe("curious");
  });

  it("picks preference motifs outside the excluded set and deterministically", () => {
    const excluded = new Set(["smoke", "rain", "path", "band", "question-mark", "heart"]);
    const first = choosePreferenceMotifs(12345);
    expect(excluded.has(first.primary)).toBe(false);
    expect(excluded.has(first.secondary)).toBe(false);
    expect(first.primary).not.toBe(first.secondary);
    expect(choosePreferenceMotifs(12345)).toEqual(first);
    const distinct = new Set(Array.from({ length: 20 }, (_, seed) => choosePreferenceMotifs(seed + 1).primary));
    expect(distinct.size).toBeGreaterThan(3);
  });

  it("scores shared experience with caps and a negative floor", () => {
    const many = [
      ...Array.from({ length: 5 }, () => event("PLAYER_SUBMITTED_DRAWING")),
      ...Array.from({ length: 5 }, () => event("PLAYER_ACCEPTED_CHARACTER_DRAWING")),
      event("CHARACTER_TRIED_DRAWING", { drawing_id: "drawing-2" }),
      ...Array.from({ length: 4 }, () => event("PLAYER_ADDED_STROKE", { drawing_id: "drawing-2" })),
      ...Array.from({ length: 3 }, () => event("PLAYER_MOVED_DRAWING", { drawing_id: "drawing-2" })),
    ];
    const breakdown = sharedExperienceBreakdown(many);
    expect(breakdown.submitted).toBe(3);
    expect(breakdown.accepted).toBe(4);
    expect(breakdown.addedStrokeOnCharacter).toBe(4);
    expect(breakdown.movedOrScaledCharacter).toBe(2);
    expect(breakdown.total).toBe(3 + 4 + 4 + 2);
    expect(giftTier(breakdown.total)).toBe("preference");

    const negative = [
      event("PLAYER_REMOVED_CHARACTER_DRAWING"),
      event("PLAYER_HIDDEN_DRAWING"),
      event("PLAYER_REMOVED_CHARACTER_DRAWING"),
    ];
    expect(sharedExperience(negative)).toBe(-2);
    expect(giftTier(sharedExperience(negative))).toBe("basic");
    expect(giftTier(5)).toBe("basic");
    expect(giftTier(6)).toBe("preference");
  });

  it("counts silent phase completion without a player submission", () => {
    const events = [event("PHASE_ENTERED", { phase_id: "FREE_PAUSE" }), event("PHASE_COMPLETED", { phase_id: "FREE_PAUSE" })];
    expect(sharedExperience(events)).toBe(1);
    const submitted = [event("PHASE_ENTERED", { phase_id: "IDENTITY" }), event("PLAYER_SUBMITTED_DRAWING", { phase_id: "IDENTITY" }), event("PHASE_COMPLETED", { phase_id: "IDENTITY" })];
    expect(sharedExperienceBreakdown(submitted).silentAdvance).toBe(0);
  });
});

describe("ReactionPolicy weighted sampling", () => {
  it("never produces a motif/relation pair outside the motif relation whitelist and excludes heart", () => {
    const ctx = buildReactionContext({
      phase: "CO_CREATION",
      drawingId: "drawing-1",
      revision: 1,
      canvasRevision: 3,
      events: [event("PHASE_ENTERED", { phase_id: "CO_CREATION" }), event("PLAYER_SUBMITTED_DRAWING", { phase_id: "CO_CREATION", event_id: "e-10" })],
      sessionSeed: 7,
    });
    expect(ctx.candidates.length).toBeGreaterThan(0);
    for (const candidate of ctx.candidates) {
      expect(ctx.allowedMotifRelations[candidate.motif]).toContain(candidate.relation);
      expect(candidate.motif).not.toBe("heart");
      expect(candidate.weight).toBeGreaterThan(0);
    }
    expect(ctx.evidenceEventIds).toEqual(["e-10"]);
    expect(ctx.turnIndex).toBe(1);
  });

  it("is reproducible for the same seed and differs across seeds", () => {
    const events = [event("PHASE_ENTERED", { phase_id: "CO_CREATION" }), event("PLAYER_SUBMITTED_DRAWING", { phase_id: "CO_CREATION" })];
    const input = { sessionSeed: 42, turnIndex: 1, phase: "CO_CREATION" as PhaseId, events, allowedDecisions: allowedDecisions("CO_CREATION"), preference: { primary: "flower", secondary: "star" } };
    const first = weightedSample(weightedSampleCandidates(input), 42, 1);
    const second = weightedSample(weightedSampleCandidates(input), 42, 1);
    expect(second).toEqual(first);
    const picks = new Set(Array.from({ length: 30 }, (_, index) => {
      const pick = weightedSample(weightedSampleCandidates(input), index + 1, 1);
      return pick ? `${pick.motif}:${pick.relation}` : "none";
    }));
    expect(picks.size).toBeGreaterThan(2);
  });

  it("boosts the preferred motif but zeroes illegal preference relations", () => {
    const events = [event("PHASE_ENTERED", { phase_id: "CHARACTER_HABIT" })];
    const candidates = weightedSampleCandidates({
      sessionSeed: 1,
      turnIndex: 0,
      phase: "CHARACTER_HABIT",
      events,
      allowedDecisions: allowedDecisions("CHARACTER_HABIT"),
      preference: { primary: "fish", secondary: "star" },
    });
    const fishAbove = candidates.find((candidate) => candidate.motif === "fish" && candidate.relation === "above");
    const fishOn = candidates.find((candidate) => candidate.motif === "fish" && candidate.relation === "on");
    expect(fishAbove!.factors.affinity).toBe(0.5);
    expect(fishOn!.factors.affinity).toBe(0.5);
    // fish does not list "inside"; no candidate may pair it with inside.
    expect(candidates.some((candidate) => candidate.motif === "fish" && candidate.relation === "inside")).toBe(false);
  });

  it("allows heart only in the ending phase", () => {
    const ending = weightedSampleCandidates({
      sessionSeed: 1, turnIndex: 0, phase: "ENDING", events: [], allowedDecisions: allowedDecisions("ENDING"), preference: { primary: "flower", secondary: "star" },
    });
    expect(ending.some((candidate) => candidate.motif === "heart")).toBe(true);
  });
});
