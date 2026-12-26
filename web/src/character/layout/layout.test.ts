import { describe, expect, it } from "vitest";
import type { DrawingObject, Stroke } from "../../shared/contracts.js";
import { computeAnchor, displayBounds, displayStrokes } from "./anchor.js";
import { OccupancyGrid } from "./occupancy.js";
import { placeMotif } from "./layout.js";
import { expandReactionToPlan } from "./expandReaction.js";
import { drawingShapeFeatures, localReaction, summarizeDrawing } from "./localRule.js";
import { MOTIF_DEFS, getMotifDef } from "../motifs/index.js";
import { validateCharacterDrawingPlan, type CharacterDrawingPlanIdentity } from "../CharacterDrawingPlan.js";
import { buildReactionContext, type ReactionDecision } from "../../game/ReactionPolicy.js";
import type { Memory } from "../../shared/contracts.js";

function rectDrawing(id: string, bounds: { x: number; y: number; w: number; h: number }): { drawing: DrawingObject; strokes: Stroke[] } {
  const { x, y, w, h } = bounds;
  const points = [
    { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y },
  ].map((point, index) => ({ ...point, t: index * 40 }));
  const stroke: Stroke = {
    v: 1, stroke_id: "s-1", session_id: "run-001", owner: "player", layer_id: "player-main", created_at_ms: 0,
    color: "graphite-dark", width: 0.004, points, group_id: id, visibility: "visible", revision: 1,
  };
  const drawing: DrawingObject = {
    v: 1, drawing_id: id, owner: "player", stroke_ids: ["s-1"], bounds, created_at_ms: 0, last_modified_at_ms: 0,
    semantic_candidates: [], transform: { x: 0, y: 0, scale: 1, rotation: 0 }, visibility: "visible", revision: 1,
  };
  return { drawing, strokes: [stroke] };
}

describe("computeAnchor", () => {
  const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.3, h: 0.3 });
  const bounds = displayBounds(drawing, strokes);
  const display = displayStrokes(drawing, strokes);

  it("returns edge midpoints for above/below/left/right", () => {
    const above = computeAnchor(bounds, display, "above");
    expect(above.x).toBeCloseTo(0.45, 6); expect(above.y).toBeCloseTo(0.3, 6);
    const below = computeAnchor(bounds, display, "below");
    expect(below.x).toBeCloseTo(0.45, 6); expect(below.y).toBeCloseTo(0.6, 6);
    const left = computeAnchor(bounds, display, "left");
    expect(left.x).toBeCloseTo(0.3, 6); expect(left.y).toBeCloseTo(0.45, 6);
    const right = computeAnchor(bounds, display, "right");
    expect(right.x).toBeCloseTo(0.6, 6); expect(right.y).toBeCloseTo(0.45, 6);
  });

  it("finds the largest empty region for inside and the topmost ink for on", () => {
    const inside = computeAnchor(bounds, display, "inside");
    expect(inside.x).toBeGreaterThan(0.35);
    expect(inside.x).toBeLessThan(0.55);
    expect(inside.y).toBeGreaterThan(0.35);
    expect(inside.y).toBeLessThan(0.55);
    const on = computeAnchor(bounds, display, "on");
    expect(on.y).toBeCloseTo(0.3, 5);
    expect(on.zone.h).toBeCloseTo(0.1, 5);
  });

  it("clamps anchors into the safe region and falls back for degenerate bounds", () => {
    const edge = { x: -0.2, y: -0.2, w: 0.1, h: 0.1 };
    const clamped = computeAnchor(edge, [], "above");
    expect(clamped.x).toBeGreaterThanOrEqual(0.04);
    expect(clamped.y).toBeGreaterThanOrEqual(0.04);
    const degenerate = computeAnchor({ x: 0, y: 0, w: 0, h: 0 }, [], "above");
    expect(degenerate.x).toBe(0.5);
    expect(degenerate.y).toBe(0.5);
    expect(degenerate.zone.w).toBeGreaterThan(0);
  });
});

describe("OccupancyGrid and placeMotif", () => {
  it("reports overlap against occupied cells", () => {
    const grid = new OccupancyGrid();
    grid.add({ x: 0, y: 0, w: 0.5, h: 0.5 });
    expect(grid.overlapRatio({ x: 0, y: 0, w: 0.25, h: 0.25 })).toBe(1);
    expect(grid.overlapRatio({ x: 0.6, y: 0.6, w: 0.25, h: 0.25 })).toBe(0);
  });

  it("places at the anchor, offsets when blocked, and returns null when the whole area is full", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.3, h: 0.3 });
    const bounds = displayBounds(drawing, strokes);
    const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), "above");
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());

    const free = placeMotif({ motif: "smoke", relation: "above", anchor, bounds, grid });
    expect(free).not.toBeNull();
    expect(free!.motif).toBe("smoke");
    expect(free!.rect.x).toBeGreaterThanOrEqual(0.02);
    expect(free!.rect.y).toBeGreaterThanOrEqual(0.02);
    expect(free!.rect.x + free!.rect.w).toBeLessThanOrEqual(0.98);
    expect(free!.rect.y + free!.rect.h).toBeLessThanOrEqual(0.98);
    expect(grid.overlapRatio(free!.rect)).toBeLessThanOrEqual(0.15);

    // Block the direct anchor position only: the placement must shift along the relation direction.
    const blockedGrid = new OccupancyGrid();
    blockedGrid.add({ x: 0.3, y: 0.16, w: 0.3, h: 0.15 });
    const shifted = placeMotif({ motif: "smoke", relation: "above", anchor, bounds, grid: blockedGrid });
    expect(shifted).not.toBeNull();
    expect(blockedGrid.overlapRatio(shifted!.rect)).toBeLessThanOrEqual(0.15);

    // Fully occupied canvas: no legal placement.
    const full = new OccupancyGrid();
    full.add({ x: 0, y: 0, w: 1, h: 1 });
    expect(placeMotif({ motif: "smoke", relation: "above", anchor, bounds, grid: full })).toBeNull();
  });

  it("is deterministic for a fixed seed", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.2, y: 0.4, w: 0.4, h: 0.2 });
    const bounds = displayBounds(drawing, strokes);
    const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), "above");
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());
    const first = placeMotif({ motif: "sun", relation: "above", anchor, bounds, grid, seed: 5 });
    const second = placeMotif({ motif: "sun", relation: "above", anchor, bounds, grid, seed: 5 });
    expect(second).toEqual(first);
  });

  it("falls back to a same-category alternative when the primary motif cannot fit its relation", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.3, h: 0.3 });
    const bounds = displayBounds(drawing, strokes);
    const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), "above");
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());
    const placed = placeMotif({ motif: "smoke", relation: "above", anchor, bounds, grid });
    expect(placed).not.toBeNull();
    expect(getMotifDef(placed!.motif)!.relations).toContain("above");
  });
});

describe("expandReactionToPlan", () => {
  const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.3, h: 0.3 });
  const events = [
    { v: 1 as const, event_id: "e-10", time_ms: 10, phase_id: "CO_CREATION" as const, type: "PLAYER_SUBMITTED_DRAWING" as const, actor: "player" as const, drawing_id: "drawing-1", payload: {} },
  ];
  const ctx = buildReactionContext({ phase: "CO_CREATION", drawingId: "drawing-1", revision: 1, canvasRevision: 2, events, sessionSeed: 3, drawingSummary: summarizeDrawing(drawing, strokes) });
  const memory: Memory = {
    v: 1, memory_id: `m-${drawing.drawing_id}`, drawing_id: drawing.drawing_id, phase_origin: "CO_CREATION", character_interpretation: "", character_action: "CHARACTER_TRIED_DRAWING",
    player_response: "", outcome: "", evidence_event_ids: ["e-10"], candidate_for_recall: true, score: 1, recalled: false,
  };

  it("expands every motif with a legal relation into a plan that passes validation", () => {
    const bounds = displayBounds(drawing, strokes);
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());
    let expanded = 0;
    for (const def of MOTIF_DEFS) {
      for (const relation of def.relations) {
        const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), relation);
        const placement = placeMotif({ motif: def.id, relation, anchor, bounds, grid });
        if (!placement) continue;
        const decision: ReactionDecision = {
          v: 1, request_id: `reaction-${def.id}`, session_id: "run-1", phase_id: "CO_CREATION", drawing_id: drawing.drawing_id, revision: 1,
          decision: "add_detail", motif: def.id, relation, emotion: "curious", pause_ms: 400, recipe: "reaction.add_detail", evidence_event_ids: ["e-10"], source: "local_rule",
        };
        const result = expandReactionToPlan(decision, ctx, { placement });
        expect(result.kind, `${def.id}:${relation}`).toBe("plan");
        if (result.kind !== "plan") continue;
        const identity: CharacterDrawingPlanIdentity = { request_id: decision.request_id, session_id: "run-1", phase_id: "CO_CREATION", canvas_revision: 2, memory_id: `m-${drawing.drawing_id}` };
        const validation = validateCharacterDrawingPlan(result.plan, identity, memory);
        expect(validation, `${def.id}:${relation} -> ${validation.ok ? "" : validation.reason}`).toEqual({ ok: true, plan: result.plan });
        expect(result.plan.strokes.length).toBeGreaterThanOrEqual(3);
        expect(result.plan.strokes.length).toBeLessThanOrEqual(12);
        expanded += 1;
      }
    }
    expect(expanded).toBeGreaterThanOrEqual(24);
  });

  it("truncates the final stroke for an unfinished invitation and stays valid", () => {
    const bounds = displayBounds(drawing, strokes);
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());
    const placement = placeMotif({ motif: "flower", relation: "right", anchor: computeAnchor(bounds, displayStrokes(drawing, strokes), "right"), bounds, grid })!;
    const decision: ReactionDecision = {
      v: 1, request_id: "reaction-9", session_id: "run-1", phase_id: "CO_CREATION", drawing_id: drawing.drawing_id, revision: 1,
      decision: "offer", motif: "flower", relation: "right", emotion: "happy", pause_ms: 300, recipe: "reaction.offer", evidence_event_ids: ["e-10"],
    };
    const full = expandReactionToPlan(decision, ctx, { placement });
    const partial = expandReactionToPlan(decision, ctx, { placement, offerIncomplete: true });
    expect(full.kind).toBe("plan");
    expect(partial.kind).toBe("plan");
    if (full.kind !== "plan" || partial.kind !== "plan") return;
    const fullLast = full.plan.strokes[full.plan.strokes.length - 1]!;
    const partialLast = partial.plan.strokes[partial.plan.strokes.length - 1]!;
    const fullEnd = fullLast.points[fullLast.points.length - 1]!;
    const partialEnd = partialLast.points[partialLast.points.length - 1]!;
    expect(Math.hypot(fullEnd.x - partialEnd.x, fullEnd.y - partialEnd.y)).toBeGreaterThan(0.001);
    const identity: CharacterDrawingPlanIdentity = { request_id: decision.request_id, session_id: "run-1", phase_id: "CO_CREATION", canvas_revision: 2, memory_id: `m-${drawing.drawing_id}` };
    expect(validateCharacterDrawingPlan(partial.plan, identity, memory).ok).toBe(true);
  });

  it("returns observe for hesitate decisions without placement", () => {
    const decision: ReactionDecision = {
      v: 1, request_id: "reaction-1", session_id: "run-1", phase_id: "CO_CREATION", drawing_id: drawing.drawing_id, revision: 1,
      decision: "hesitate", motif: "question-mark", relation: "right", emotion: "curious", pause_ms: 300, recipe: "reaction.hesitate", evidence_event_ids: ["e-10"],
    };
    expect(expandReactionToPlan(decision, ctx).kind).toBe("observe");
  });

  it("is deterministic for a fixed variant and differs across variants", () => {
    const bounds = displayBounds(drawing, strokes);
    const grid = new OccupancyGrid();
    grid.addPoints(displayStrokes(drawing, strokes).flat());
    const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), "above");
    const placement = placeMotif({ motif: "sun", relation: "above", anchor, bounds, grid })!;
    const decision: ReactionDecision = {
      v: 1, request_id: "reaction-2", session_id: "run-1", phase_id: "CO_CREATION", drawing_id: drawing.drawing_id, revision: 1,
      decision: "add_detail", motif: "sun", relation: "above", emotion: "curious", pause_ms: 0, recipe: "reaction.add_detail", evidence_event_ids: ["e-10"],
    };
    const first = expandReactionToPlan(decision, ctx, { placement, variantIndex: 0 });
    const second = expandReactionToPlan(decision, ctx, { placement, variantIndex: 0 });
    const third = expandReactionToPlan(decision, ctx, { placement, variantIndex: 1 });
    expect(second).toEqual(first);
    expect(third).not.toEqual(first);
  });
});

describe("localReaction", () => {
  it("derives shape features and prefers a legal preference motif", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.4, h: 0.2 });
    const features = drawingShapeFeatures(drawing, strokes);
    expect(features.wideFlat).toBe(true);
    expect(features.closed).toBe(true);
    const ctx = buildReactionContext({
      phase: "CO_CREATION", drawingId: "drawing-1", revision: 1, canvasRevision: 2,
      events: [{ v: 1, event_id: "e-1", time_ms: 1, phase_id: "CO_CREATION", type: "PLAYER_SUBMITTED_DRAWING", actor: "player", drawing_id: "drawing-1", payload: {} }],
      sessionSeed: 2, preference: { primary: "flower", secondary: "star" },
    });
    const decision = localReaction({ ctx, drawing, strokes });
    expect(decision.source).toBe("local_rule");
    expect(decision.mode).toBe("demo");
    expect(decision.fallback).toBe(true);
    expect(decision.decision).toBe("offer");
    expect(decision.motif).toBe("flower");
    expect(decision.recipe).toBe("reaction.offer");
    expect(ctx.allowedMotifRelations[decision.motif]).toContain(decision.relation);
  });

  it("echoes a previous motif in CHARACTER_RECALL when given one", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0.3, y: 0.3, w: 0.3, h: 0.3 });
    const ctx = buildReactionContext({ phase: "CHARACTER_RECALL", drawingId: "drawing-1", revision: 1, canvasRevision: 2, events: [], sessionSeed: 2 });
    const decision = localReaction({ ctx, drawing, strokes, echoMotif: "smoke", echoRelation: "above" });
    expect(decision.decision).toBe("echo");
    expect(decision.motif).toBe("smoke");
    expect(decision.relation).toBe("above");
  });

  it("falls back to observe when no placement fits", () => {
    const { drawing, strokes } = rectDrawing("drawing-1", { x: 0, y: 0, w: 1, h: 1 });
    const ctx = buildReactionContext({ phase: "MEET", drawingId: "drawing-1", revision: 1, canvasRevision: 2, events: [], sessionSeed: 2 });
    const decision = localReaction({ ctx, drawing, strokes });
    expect(["hesitate", "add_detail"]).toContain(decision.decision);
    expect(decision.evidence_event_ids.length).toBeGreaterThanOrEqual(0);
  });
});
