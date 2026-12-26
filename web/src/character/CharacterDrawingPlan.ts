import type { Memory, PhaseId, StrokePoint } from "../shared/contracts.js";

export interface CharacterDrawingPlanIdentity {
  request_id: string;
  session_id: string;
  phase_id: PhaseId;
  canvas_revision: number;
  memory_id: string;
}

export interface PlannedStroke {
  id: string;
  points: StrokePoint[];
  width: number;
  style: "blue-gray" | "graphite-soft";
}

export interface CharacterDrawingPlan extends CharacterDrawingPlanIdentity {
  v: 1;
  expression_intent: "remember_detail" | "offer_company" | "share_attempt";
  evidence_event_ids: string[];
  composition: { x: number; y: number; w: number; h: number };
  strokes: PlannedStroke[];
  performance: { pause_ms: number };
  presentation: "place_between" | "leave_on_paper";
}

export type PlanValidation = { ok: true; plan: CharacterDrawingPlan } | { ok: false; reason: string };

const INTENTS = new Set<CharacterDrawingPlan["expression_intent"]>(["remember_detail", "offer_company", "share_attempt"]);
const PRESENTATIONS = new Set<CharacterDrawingPlan["presentation"]>(["place_between", "leave_on_paper"]);

export function validateCharacterDrawingPlan(value: unknown, expected: CharacterDrawingPlanIdentity, memory: Memory): PlanValidation {
  if (!value || typeof value !== "object") return { ok: false, reason: "plan_not_object" };
  const plan = value as Partial<CharacterDrawingPlan>;
  if (typeof plan.request_id !== "string" || typeof plan.session_id !== "string" || typeof plan.phase_id !== "string" || typeof plan.memory_id !== "string" || typeof plan.canvas_revision !== "number") return { ok: false, reason: "identity_invalid" };
  if (plan.v !== 1) return { ok: false, reason: "unsupported_version" };
  for (const key of ["request_id", "session_id", "phase_id", "canvas_revision", "memory_id"] as const) {
    if (plan[key] !== expected[key]) return { ok: false, reason: `identity_mismatch:${key}` };
  }
  if (plan.memory_id !== memory.memory_id || memory.evidence_event_ids.length === 0) return { ok: false, reason: "memory_not_valid" };
  if (!Array.isArray(plan.evidence_event_ids) || plan.evidence_event_ids.length === 0 || plan.evidence_event_ids.some((id) => !memory.evidence_event_ids.includes(id))) return { ok: false, reason: "evidence_not_in_memory" };
  if (typeof plan.expression_intent !== "string" || !INTENTS.has(plan.expression_intent as CharacterDrawingPlan["expression_intent"])) return { ok: false, reason: "invalid_intent" };
  const rect = plan.composition;
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0 || rect.x + rect.w > 1 || rect.y + rect.h > 1) return { ok: false, reason: "invalid_composition" };
  if (!Array.isArray(plan.strokes) || plan.strokes.length < 3 || plan.strokes.length > 12) return { ok: false, reason: "stroke_count_out_of_range" };
  let pointCount = 0;
  let duration = 0;
  const ids = new Set<string>();
  for (const stroke of plan.strokes) {
    if (!stroke || typeof stroke.id !== "string" || !stroke.id || ids.has(stroke.id)) return { ok: false, reason: "invalid_stroke_id" };
    ids.add(stroke.id);
    if (stroke.style !== "blue-gray" && stroke.style !== "graphite-soft") return { ok: false, reason: "invalid_stroke_style" };
    if (!Number.isFinite(stroke.width) || stroke.width < 0.001 || stroke.width > 0.02) return { ok: false, reason: "invalid_stroke_width" };
    if (!Array.isArray(stroke.points) || stroke.points.length < 4 || stroke.points.length > 100) return { ok: false, reason: "invalid_point_count" };
    pointCount += stroke.points.length;
    if (pointCount > 800) return { ok: false, reason: "total_point_limit" };
    let lastTime = -1;
    for (const point of stroke.points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.t) || point.x < rect.x || point.x > rect.x + rect.w || point.y < rect.y || point.y > rect.y + rect.h || point.t < lastTime || point.t > 8000) return { ok: false, reason: "invalid_point" };
      lastTime = point.t;
      duration = Math.max(duration, point.t);
    }
  }
  if (duration > 8000 || !plan.performance || !Number.isFinite(plan.performance.pause_ms) || plan.performance.pause_ms < 0 || plan.performance.pause_ms > 2500) return { ok: false, reason: "invalid_performance" };
  if (typeof plan.presentation !== "string" || !PRESENTATIONS.has(plan.presentation as CharacterDrawingPlan["presentation"])) return { ok: false, reason: "invalid_presentation" };
  return { ok: true, plan: plan as CharacterDrawingPlan };
}

const outline = (id: string, points: Array<[number, number]>): PlannedStroke => ({ id, style: "blue-gray", width: 0.004, points: points.map(([x, y], i) => ({ x, y, t: i * 70 })) });

export const OFFLINE_PLAN_FIXTURES = {
  normal: (identity: CharacterDrawingPlanIdentity, memory: Memory): CharacterDrawingPlan => {
    const x = 0.26;
    const y = 0.26;
    return { ...identity, v: 1, expression_intent: "remember_detail", evidence_event_ids: [...memory.evidence_event_ids], composition: { x, y, w: 0.42, h: 0.42 }, strokes: [outline("body", [[x + .05, y + .22], [x + .1, y + .12], [x + .22, y + .08], [x + .34, y + .13], [x + .38, y + .23], [x + .31, y + .34], [x + .17, y + .37], [x + .07, y + .31], [x + .05, y + .22]]), outline("fin", [[x + .11, y + .16], [x + .07, y + .12], [x + .04, y + .11], [x + .12, y + .23]]), outline("eye", [[x + .29, y + .18], [x + .295, y + .185], [x + .3, y + .18], [x + .295, y + .175]]), outline("ground", [[x + .1, y + .34], [x + .16, y + .36], [x + .2, y + .38], [x + .25, y + .37], [x + .3, y + .35], [x + .36, y + .31]])], performance: { pause_ms: 450 }, presentation: "place_between" };
  },
  short: (identity: CharacterDrawingPlanIdentity, memory: Memory): CharacterDrawingPlan => ({ ...identity, v: 1, expression_intent: "offer_company", evidence_event_ids: [...memory.evidence_event_ids], composition: { x: .1, y: .1, w: .8, h: .8 }, strokes: [outline("short-a", [[.2, .2], [.25, .22], [.29, .24], [.31, .26]]), outline("short-b", [[.22, .3], [.26, .32], [.3, .31], [.34, .28]]), outline("short-c", [[.24, .24], [.25, .28], [.26, .3], [.27, .32]])], performance: { pause_ms: 0 }, presentation: "leave_on_paper" }),
};
