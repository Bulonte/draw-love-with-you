import { describe, expect, it } from "vitest";
import type { Memory, PhaseId } from "../shared/contracts.js";
import { OFFLINE_PLAN_FIXTURES, validateCharacterDrawingPlan, type CharacterDrawingPlanIdentity } from "./CharacterDrawingPlan.js";

const memory: Memory = {
  v: 1, memory_id: "m-1", drawing_id: "drawing-1", phase_origin: "IDENTITY", character_interpretation: "看见了线条", character_action: "CHARACTER_TRIED_DRAWING", player_response: "玩家添了一笔", outcome: "两种线条在一起", evidence_event_ids: ["e-1", "e-2"], candidate_for_recall: true, score: 2, recalled: false,
};
const identity: CharacterDrawingPlanIdentity = { request_id: "r-1", session_id: "run-001", phase_id: "CHARACTER_RECALL" as PhaseId, canvas_revision: 4, memory_id: memory.memory_id };

function clonePlan() { return structuredClone(OFFLINE_PLAN_FIXTURES.normal(identity, memory)); }

describe("CharacterDrawingPlan validation", () => {
  it("accepts the deterministic fixture with a varied multi stroke doodle", () => {
    expect(validateCharacterDrawingPlan(OFFLINE_PLAN_FIXTURES.normal(identity, memory), identity, memory).ok).toBe(true);
  });

  it.each([
    ["wrong identity", (plan: ReturnType<typeof clonePlan>) => { plan.session_id = "other"; }, "identity_mismatch:session_id"],
    ["wrong memory", (plan: ReturnType<typeof clonePlan>) => { plan.memory_id = "other"; }, "identity_mismatch:memory_id"],
    ["foreign evidence", (plan: ReturnType<typeof clonePlan>) => { plan.evidence_event_ids = ["e-unknown"]; }, "evidence_not_in_memory"],
    ["out of bounds", (plan: ReturnType<typeof clonePlan>) => { plan.strokes[0]!.points[0]!.x = 2; }, "invalid_point"],
    ["non finite coordinate", (plan: ReturnType<typeof clonePlan>) => { plan.strokes[0]!.points[0]!.x = Number.NaN; }, "invalid_point"],
    ["too many strokes", (plan: ReturnType<typeof clonePlan>) => { plan.strokes = Array.from({ length: 13 }, (_, i) => ({ ...plan.strokes[0]!, id: `s-${i}`, points: plan.strokes[0]!.points.map((point, index) => ({ ...point, t: index * 100 })) })); }, "stroke_count_out_of_range"],
    ["illegal style", (plan: ReturnType<typeof clonePlan>) => { (plan.strokes[0] as { style: string }).style = "rainbow"; }, "invalid_stroke_style"],
    ["duration limit", (plan: ReturnType<typeof clonePlan>) => { plan.strokes[0]!.points[1]!.t = 9000; }, "invalid_point"],
    ["missing presentation", (plan: ReturnType<typeof clonePlan>) => { plan.strokes = plan.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point, index) => ({ ...point, t: index * 100 })) })); plan.strokes[0]!.points.push({ x: 0.31, y: 0.31, t: 900 }); (plan as { presentation?: string }).presentation = undefined; }, "invalid_presentation"],
  ])("rejects %s", (_label, mutate, expectedReason) => {
    const plan = clonePlan();
    mutate(plan);
    const result = validateCharacterDrawingPlan(plan, identity, memory);
    expect(result).toEqual({ ok: false, reason: expectedReason });
  });

  it("rejects stale revision and invalid memory", () => {
    const stale = { ...identity, canvas_revision: identity.canvas_revision + 1 };
    expect(validateCharacterDrawingPlan(clonePlan(), stale, memory)).toEqual({ ok: false, reason: "identity_mismatch:canvas_revision" });
    expect(validateCharacterDrawingPlan(clonePlan(), identity, { ...memory, evidence_event_ids: [] })).toEqual({ ok: false, reason: "memory_not_valid" });
  });
});
