import type { StrokePoint } from "../../shared/contracts.js";
import type { CharacterDrawingPlan, PlannedStroke } from "../CharacterDrawingPlan.js";
import { getMotifDef, resolveMotifStrokes } from "../motifs/index.js";
import type { MotifRelation } from "../motifs/types.js";
import type { ReactionContext } from "../../game/ReactionPolicy.js";
import type { ReactionDecision } from "../../game/ReactionPolicy.js";
import type { AnchorResult, Rect } from "./anchor.js";
import type { MotifPlacement } from "./layout.js";

export type ExpandedReaction = { kind: "plan"; plan: CharacterDrawingPlan; placement: MotifPlacement } | { kind: "observe" };

export interface ExpandReactionOptions {
  /** When true the last stroke is shortened by 10-20% to leave an unfinished invitation. */
  offerIncomplete?: boolean;
  /** Fixed variant index (deterministic when omitted via hash(seed, turn_index)). */
  variantIndex?: number;
  /** Precomputed placement (skip layout). */
  placement?: MotifPlacement;
  /** Canvas-space anchor for the motif when placement is not given. */
  anchor?: AnchorResult;
  /** Bounds of the player's drawing in display space. */
  bounds?: Rect;
  /** Explicit relation override (defaults to decision.relation). */
  relation?: MotifRelation;
  /** Deterministic seed; defaults to context turn index. */
  seed?: number;
}

const MIN_STROKES = 3;
const MAX_STROKES = 12;
const MIN_POINTS_PER_STROKE = 4;
const MAX_POINTS_PER_STROKE = 100;
const MIN_WIDTH = 0.001;
const MAX_WIDTH = 0.02;
const EDGE_PADDING = 0.004;
const STROKE_PAUSE_MS = 90;

function hash(seed: number, salt: number): number {
  let x = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

interface RawStroke { id: string; style: "blue-gray" | "graphite-soft"; width: number; points: Array<{ x: number; y: number }>; }

function polylineLength(points: ReadonlyArray<{ x: number; y: number }>): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y);
  return total;
}

function resamplePolyline(points: ReadonlyArray<{ x: number; y: number }>, count: number): Array<{ x: number; y: number }> {
  if (points.length === 0) return [];
  if (points.length === 1 || count <= 1) return Array.from({ length: count }, () => ({ ...points[0]! }));
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) lengths.push(lengths[index - 1]! + Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y));
  const total = lengths[lengths.length - 1]!;
  if (total <= 0) return Array.from({ length: count }, () => ({ ...points[0]! }));
  const result: Array<{ x: number; y: number }> = [];
  for (let sample = 0; sample < count; sample += 1) {
    const target = (sample / (count - 1)) * total;
    let segment = 1;
    while (segment < points.length - 1 && lengths[segment]! < target) segment += 1;
    const start = points[segment - 1]!;
    const end = points[segment]!;
    const span = lengths[segment]! - lengths[segment - 1]!;
    const ratio = span > 0 ? (target - lengths[segment - 1]!) / span : 0;
    result.push({ x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio });
  }
  return result;
}

function truncatePolyline(points: ReadonlyArray<{ x: number; y: number }>, keepRatio: number): Array<{ x: number; y: number }> {
  if (points.length <= 2) return points.map((point) => ({ ...point }));
  const lengths = [0];
  for (let index = 1; index < points.length; index += 1) lengths.push(lengths[index - 1]! + Math.hypot(points[index]!.x - points[index - 1]!.x, points[index]!.y - points[index - 1]!.y));
  const target = lengths[lengths.length - 1]! * keepRatio;
  const result = [points[0]!];
  for (let index = 1; index < points.length; index += 1) {
    if (lengths[index]! <= target) { result.push(points[index]!); continue; }
    const previous = points[index - 1]!;
    const current = points[index]!;
    const span = lengths[index]! - lengths[index - 1]!;
    const ratio = span > 0 ? (target - lengths[index - 1]!) / span : 0;
    result.push({ x: previous.x + (current.x - previous.x) * ratio, y: previous.y + (current.y - previous.y) * ratio });
    break;
  }
  if (result.length < 2) result.push(points[points.length - 1]!);
  return result.map((point) => ({ ...point }));
}

/** Maps local motif space (0..1) to canvas coordinates, preserving the motif's aspect ratio. */
function toCanvasPoint(point: { x: number; y: number }, placement: MotifPlacement): { x: number; y: number } {
  return { x: placement.x + point.x * placement.w, y: placement.y + point.y * placement.h };
}

function clampPoint(point: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.min(1 - EDGE_PADDING, Math.max(EDGE_PADDING, point.x)), y: Math.min(1 - EDGE_PADDING, Math.max(EDGE_PADDING, point.y)) };
}

function ensurePointCount(points: Array<{ x: number; y: number }>, minimum: number): Array<{ x: number; y: number }> {
  if (points.length >= minimum) return points;
  return resamplePolyline(points, minimum);
}

/** Splits the longest stroke in half (or thirds) until the minimum stroke count is reached. */
function splitUntilEnough(strokes: RawStroke[], minimum: number): RawStroke[] {
  const result = strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point) => ({ ...point })) }));
  while (result.length < minimum) {
    let longestIndex = 0;
    let longestLength = -1;
    for (let index = 0; index < result.length; index += 1) {
      const length = polylineLength(result[index]!.points);
      if (length > longestLength) { longestLength = length; longestIndex = index; }
    }
    const source = result[longestIndex]!;
    if (source.points.length < 2) break;
    const half = Math.max(1, Math.floor(source.points.length / 2));
    const first: RawStroke = { ...source, id: `${source.id}-a`, points: source.points.slice(0, half + 1).map((point) => ({ ...point })) };
    const second: RawStroke = { ...source, id: `${source.id}-b`, points: source.points.slice(half).map((point) => ({ ...point })) };
    result.splice(longestIndex, 1, first, second);
  }
  return result;
}

/** Merges the shortest stroke into its nearest neighbour until the count fits the maximum. */
function mergeUntilFew(strokes: RawStroke[], maximum: number): RawStroke[] {
  const result = strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point) => ({ ...point })) }));
  while (result.length > maximum) {
    let shortestIndex = 0;
    let shortestLength = Infinity;
    for (let index = 0; index < result.length; index += 1) {
      const length = polylineLength(result[index]!.points);
      if (length < shortestLength) { shortestLength = length; shortestIndex = index; }
    }
    const source = result[shortestIndex]!;
    let neighbour = shortestIndex === 0 ? 1 : shortestIndex - 1;
    if (neighbour >= result.length) neighbour = result.length - 2;
    const target = result[neighbour]!;
    const merged: RawStroke = {
      ...target,
      points: [...target.points, ...source.points].map((point) => ({ ...point })),
    };
    result[neighbour] = merged;
    result.splice(shortestIndex, 1);
  }
  return result;
}

function normalizeRawStrokes(strokes: RawStroke[]): RawStroke[] {
  let normalized = strokes.map((stroke) => ({
    ...stroke,
    width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, stroke.width)),
    points: ensurePointCount(stroke.points, MIN_POINTS_PER_STROKE).slice(0, MAX_POINTS_PER_STROKE),
  }));
  if (normalized.length < MIN_STROKES) normalized = splitUntilEnough(normalized, MIN_STROKES);
  if (normalized.length > MAX_STROKES) normalized = mergeUntilFew(normalized, MAX_STROKES);
  return normalized.map((stroke, index) => ({
    ...stroke,
    id: `${stroke.id || "stroke"}-${index + 1}`,
    points: ensurePointCount(stroke.points, MIN_POINTS_PER_STROKE).slice(0, MAX_POINTS_PER_STROKE),
  }));
}

function assignTimes(strokes: RawStroke[]): { strokes: PlannedStroke[]; totalDuration: number } {
  const lengths = strokes.map((stroke) => Math.max(1e-6, polylineLength(stroke.points)));
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  const totalDuration = Math.round(Math.min(2200, Math.max(900, 900 + (lengths[lengths.length - 1]! / totalLength) * 1300)));
  const pauseTotal = STROKE_PAUSE_MS * Math.max(0, strokes.length - 1);
  const drawingBudget = Math.max(300, totalDuration - pauseTotal);
  let cursor = 0;
  const planned: PlannedStroke[] = strokes.map((stroke, index) => {
    const share = lengths[index]! / totalLength;
    const duration = Math.max(60, Math.round(drawingBudget * share));
    const points: StrokePoint[] = stroke.points.map((point, pointIndex) => ({
      x: point.x,
      y: point.y,
      t: Math.min(8000, cursor + Math.round((pointIndex / (stroke.points.length - 1)) * duration)),
    }));
    cursor += duration + STROKE_PAUSE_MS;
    return { id: `${stroke.id}`, points, width: stroke.width, style: stroke.style };
  });
  return { strokes: planned, totalDuration };
}

function compositionFor(strokes: PlannedStroke[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
    }
  }
  const x = Math.max(0, minX - EDGE_PADDING);
  const y = Math.max(0, minY - EDGE_PADDING);
  const w = Math.min(1 - x, Math.max(0.001, maxX - minX + EDGE_PADDING * 2));
  const h = Math.min(1 - y, Math.max(0.001, maxY - minY + EDGE_PADDING * 2));
  return { x, y, w, h };
}

function intentFor(decision: ReactionDecision["decision"]): CharacterDrawingPlan["expression_intent"] {
  switch (decision) {
    case "add_detail":
    case "relay": return "share_attempt";
    case "offer":
    case "echo": return "remember_detail";
    default: return "offer_company";
  }
}

function presentationFor(decision: ReactionDecision["decision"]): CharacterDrawingPlan["presentation"] {
  return decision === "offer" || decision === "echo" ? "place_between" : "leave_on_paper";
}

/**
 * Expands a validated ReactionDecision into a CharacterDrawingPlan using the hand-drawn motif library.
 * The result always satisfies validateCharacterDrawingPlan (3-12 strokes, >=4 points per stroke, t <= 8000).
 * Returns { kind: "observe" } when no legal placement exists (the character only watches and hesitates).
 */
export function expandReactionToPlan(decision: ReactionDecision, ctx: ReactionContext, options: ExpandReactionOptions = {}): ExpandedReaction {
  if (decision.decision === "hesitate" && !options.placement && !options.anchor) return { kind: "observe" };
  const def = getMotifDef(decision.motif);
  const placement = options.placement;
  if (!def || !placement) return { kind: "observe" };
  const seed = options.seed ?? ctx.turnIndex + 1;
  const variantIndex = options.variantIndex ?? (hash(seed, ctx.turnIndex) % def.variants.length);
  const relation = options.relation ?? decision.relation;
  if (!def.relations.includes(relation)) return { kind: "observe" };

  const resolved = resolveMotifStrokes(def, variantIndex);
  let raw: RawStroke[] = resolved.map((stroke, index) => {
    const points = stroke.points.map((point) => clampPoint(toCanvasPoint(point, placement)));
    return { id: `motif-${def.id}-${index + 1}`, style: stroke.style, width: stroke.width, points };
  });

  if (options.offerIncomplete && raw.length > 0) {
    const lastIndex = raw.length - 1;
    const last = raw[lastIndex]!;
    const keep = 0.8 + (hash(seed, 31) % 11) / 100; // 0.80..0.90 => cut 10-20%
    raw[lastIndex] = { ...last, points: truncatePolyline(last.points, keep) };
  }

  raw = normalizeRawStrokes(raw);
  const { strokes } = assignTimes(raw);
  const evidence = decision.evidence_event_ids.filter((id) => ctx.evidenceEventIds.includes(id));
  const fallbackEvidence = evidence.length > 0 ? evidence : [...ctx.evidenceEventIds].slice(-1);
  if (fallbackEvidence.length === 0) return { kind: "observe" };

  const plan: CharacterDrawingPlan = {
    v: 1,
    request_id: decision.request_id,
    session_id: ctx.sessionId,
    phase_id: decision.phase_id,
    canvas_revision: ctx.canvasRevision,
    memory_id: `m-${ctx.drawingId}`,
    expression_intent: intentFor(decision.decision),
    evidence_event_ids: fallbackEvidence,
    composition: compositionFor(strokes),
    strokes,
    performance: { pause_ms: Math.min(2500, Math.max(0, decision.pause_ms)) },
    presentation: presentationFor(decision.decision),
  };
  return { kind: "plan", plan, placement };
}
