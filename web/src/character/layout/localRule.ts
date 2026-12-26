import type { DrawingObject, Stroke } from "../../shared/contracts.js";
import { MOTIF_DEFS, getMotifDef } from "../motifs/index.js";
import type { MotifRelation } from "../motifs/types.js";
import {
  RECIPE_BY_DECISION,
  allowedDecisions,
  allowedEmotions,
  deriveEmotionBaseline,
  type ReactionContext,
  type ReactionDecision,
  type ReactionDecisionKind,
} from "../../game/ReactionPolicy.js";
import { computeAnchor, displayBounds, displayStrokes, type Rect } from "./anchor.js";
import { OccupancyGrid } from "./occupancy.js";
import { placeMotif } from "./layout.js";

export interface LocalReactionInput {
  ctx: ReactionContext;
  drawing: DrawingObject;
  strokes: readonly Stroke[];
  /** Motif/relation to echo in CHARACTER_RECALL when a previous motif is known. */
  echoMotif?: string;
  echoRelation?: MotifRelation;
  requestId?: string;
  sessionId?: string;
}

export interface DrawingShapeFeatures {
  aspect: number;
  closed: boolean;
  strokeCount: number;
  pointCount: number;
  wideFlat: boolean;
  tallNarrow: boolean;
  openCurve: boolean;
  abstractMany: boolean;
}

function pointCountOf(drawing: DrawingObject, strokes: readonly Stroke[]): number {
  return strokes.filter((stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible")
    .reduce((sum, stroke) => sum + stroke.points.length, 0);
}

/** Shape features used by the local rule table; only geometry, never semantics. */
export function drawingShapeFeatures(drawing: DrawingObject, strokes: readonly Stroke[]): DrawingShapeFeatures {
  const visible = strokes.filter((stroke) => stroke.group_id === drawing.drawing_id && stroke.visibility === "visible");
  const bounds = displayBounds(drawing, strokes);
  const aspect = bounds.h > 0 ? bounds.w / bounds.h : 1;
  let closed = false;
  for (const stroke of visible) {
    if (stroke.points.length < 3) continue;
    const first = stroke.points[0]!;
    const last = stroke.points[stroke.points.length - 1]!;
    if (Math.hypot(last.x - first.x, last.y - first.y) < 0.03) { closed = true; break; }
  }
  const pointCount = pointCountOf(drawing, strokes);
  const wideFlat = aspect >= 1.25;
  const tallNarrow = aspect <= 0.75;
  const openCurve = !closed && visible.length <= 2;
  const abstractMany = pointCount >= 24 || visible.length >= 4;
  return { aspect, closed, strokeCount: visible.length, pointCount, wideFlat, tallNarrow, openCurve, abstractMany };
}

/** Deterministic id for a local reaction request. */
export function localRequestId(seed: number): string {
  return `reaction-${Math.max(1, Math.abs(Math.trunc(seed)))}`;
}

function legalPlacement(drawing: DrawingObject, strokes: readonly Stroke[], relation: MotifRelation, motif: string): boolean {
  const bounds = displayBounds(drawing, strokes);
  const anchor = computeAnchor(bounds, displayStrokes(drawing, strokes), relation);
  const grid = new OccupancyGrid();
  grid.addPoints(displayStrokes(drawing, strokes).flat());
  return placeMotif({ motif, relation, anchor, bounds, grid }) !== null;
}

function pickPreferenceRelation(drawing: DrawingObject, strokes: readonly Stroke[], preferenceMotif: string): MotifRelation | null {
  const def = getMotifDef(preferenceMotif);
  if (!def) return null;
  for (const relation of def.relations) {
    if (legalPlacement(drawing, strokes, relation, preferenceMotif)) return relation;
  }
  return null;
}

function echoFromContext(ctx: ReactionContext): { motif: string; relation: MotifRelation } | null {
  // Candidates already encode legal motif/relation pairs; the first non-heart candidate is the best echo.
  const candidate = ctx.candidates.find((item) => item.motif !== "heart");
  return candidate ? { motif: candidate.motif, relation: candidate.relation } : null;
}

function decisionForShape(features: DrawingShapeFeatures, phase: ReactionContext["phase"]): { decision: ReactionDecisionKind; motif: string; relation: MotifRelation } | null {
  if (features.abstractMany) return null; // handled by echo preference
  if (features.wideFlat && features.closed) return { decision: "add_detail", motif: "smoke", relation: "above" };
  if (features.wideFlat) return { decision: "add_detail", motif: "sun", relation: "above" };
  if (features.tallNarrow) return { decision: "relay", motif: "flower", relation: "right" };
  if (features.openCurve) return { decision: "relay", motif: "grass", relation: "below" };
  return phase === "ENDING" ? { decision: "offer", motif: "sun", relation: "above" } : { decision: "hesitate", motif: "star", relation: "right" };
}

/**
 * §5.4 local rule table: phase baseline + drawing shape features -> ReactionDecision.
 * Always marked source "local_rule" (never disguised as a live AI result) and falls back to
 * "observe -> hesitate -> keep the drawing" when nothing legal fits.
 */
export function localReaction(input: LocalReactionInput): ReactionDecision {
  const { ctx, drawing, strokes } = input;
  const features = drawingShapeFeatures(drawing, strokes);
  const allowed = allowedDecisions(ctx.phase);
  const emotions = allowedEmotions(ctx.phase, []);
  const fallbackEmotion = emotions[0] ?? deriveEmotionBaseline(ctx.phase, []);
  const requestId = input.requestId ?? localRequestId(ctx.turnIndex + 1);
  const sessionId = input.sessionId ?? ctx.sessionId;
  const base = {
    v: 1 as const,
    request_id: requestId,
    session_id: sessionId,
    phase_id: ctx.phase,
    drawing_id: drawing.drawing_id,
    revision: drawing.revision,
    emotion: fallbackEmotion,
    evidence_event_ids: [...ctx.evidenceEventIds],
    mode: "demo" as const,
    fallback: true,
    source: "local_rule" as const,
  };
  const choose = (decision: ReactionDecisionKind, motif: string, relation: MotifRelation): ReactionDecision => ({
    ...base,
    decision,
    recipe: RECIPE_BY_DECISION[decision],
    motif,
    relation,
    pause_ms: 350,
  });
  const observe = (): ReactionDecision => {
    const def = getMotifDef("question-mark") ?? MOTIF_DEFS[0]!;
    return choose(allowed.includes("hesitate") ? "hesitate" : (allowed[0] ?? "hesitate"), def.id, def.relations[0] ?? "right");
  };
  const legalOrFallback = (decision: ReactionDecisionKind, motif: string, relation: MotifRelation): ReactionDecision => {
    const def = getMotifDef(motif);
    if (def && def.relations.includes(relation) && legalPlacement(drawing, strokes, relation, motif)) return choose(decision, motif, relation);
    return observe();
  };

  // 1. Preference motif inside a legal relation first (it is how the character is "learned").
  if (allowed.includes("offer") && ctx.preference.primary !== "heart") {
    const relation = pickPreferenceRelation(drawing, strokes, ctx.preference.primary);
    if (relation) return choose("offer", ctx.preference.primary, relation);
  }

  // 2. CHARACTER_RECALL echo: reuse a previous motif when the context provides one.
  if (allowed.includes("echo")) {
    if (input.echoMotif && input.echoRelation && legalPlacement(drawing, strokes, input.echoRelation, input.echoMotif)) {
      return choose("echo", input.echoMotif, input.echoRelation);
    }
    const echoed = echoFromContext(ctx);
    if (echoed && legalPlacement(drawing, strokes, echoed.relation, echoed.motif)) return choose("echo", echoed.motif, echoed.relation);
    return observe();
  }

  // 3. Shape features choose a candidate; the phase baseline must allow its decision.
  const shaped = decisionForShape(features, ctx.phase);
  if (shaped && allowed.includes(shaped.decision)) {
    return legalOrFallback(shaped.decision, shaped.motif, shaped.relation);
  }
  if (shaped && allowed.length > 0) {
    const decision = allowed.includes("add_detail") ? "add_detail" : allowed[0]!;
    return legalOrFallback(decision, shaped.motif, shaped.relation);
  }
  if (allowed.includes("echo") && ctx.candidates.length > 0) {
    const echoed = echoFromContext(ctx);
    if (echoed && legalPlacement(drawing, strokes, echoed.relation, echoed.motif)) return choose("echo", echoed.motif, echoed.relation);
  }
  return observe();
}

/** Builds the drawing summary sent to the server (bounds/strokes/closed/shape). */
export function summarizeDrawing(drawing: DrawingObject, strokes: readonly Stroke[]): string {
  const bounds = displayBounds(drawing, strokes);
  const features = drawingShapeFeatures(drawing, strokes);
  return `bounds ${bounds.x.toFixed(2)},${bounds.y.toFixed(2)},${bounds.w.toFixed(2)},${bounds.h.toFixed(2)}; strokes ${features.strokeCount}; points ${features.pointCount}; ${features.closed ? "closed" : "open"}; ${features.wideFlat ? "wide" : features.tallNarrow ? "tallish" : "balanced"}`;
}

export type { Rect };
