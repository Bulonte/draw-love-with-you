import { MOTIF_DEFS, getMotifDef } from "../motifs/index.js";
import type { MotifDef, MotifRelation } from "../motifs/types.js";
import type { AnchorResult, Rect } from "./anchor.js";
import type { OccupancyGrid } from "./occupancy.js";

export interface MotifPlacement {
  motif: string;
  category: MotifDef["category"];
  relation: MotifRelation;
  scale: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rect: Rect;
}

export interface PlaceMotifInput {
  motif: string;
  relation: MotifRelation;
  anchor: AnchorResult;
  bounds: Rect;
  grid: OccupancyGrid;
  seed?: number;
}

const MIN_SCALE = 0.08;
const MAX_SCALE = 0.28;
const MIN_VISIBLE_SIZE = 0.11;
const MAX_OVERLAP = 0.15;
const EDGE_MIN = 0.02;
const EDGE_MAX = 0.98;
const RELATION_STEP = 0.04;
const RELATION_RETRIES = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Scale is the motif's longest side in canvas-normalized units (0.08..0.28, with a visible floor). */
export function motifScale(def: MotifDef, bounds: Rect): number {
  const longest = Math.max(def.size.w, def.size.h);
  const minSide = Math.min(bounds.w, bounds.h);
  const raw = minSide > 0 ? (minSide * 0.9) / longest : 0.18;
  const clamped = clamp(raw, MIN_SCALE, MAX_SCALE);
  return Math.max(clamped, Math.min(MAX_SCALE, MIN_VISIBLE_SIZE));
}

function relationDirection(relation: MotifRelation): { dx: number; dy: number } {
  switch (relation) {
    case "above": return { dx: 0, dy: -1 };
    case "below": return { dx: 0, dy: 1 };
    case "left": return { dx: -1, dy: 0 };
    case "right": return { dx: 1, dy: 0 };
    case "inside": return { dx: 0, dy: 0 };
    case "on": return { dx: 0, dy: -0.5 };
    default: return { dx: 0, dy: 0 };
  }
}

function rectAt(def: MotifDef, scale: number, anchorX: number, anchorY: number): { x: number; y: number; w: number; h: number } {
  const longest = Math.max(def.size.w, def.size.h);
  const w = (def.size.w / longest) * scale;
  const h = (def.size.h / longest) * scale;
  let x = anchorX - w / 2;
  let y = anchorY - h / 2;
  if (def.anchor === "bottom-center") y = anchorY - h;
  else if (def.anchor === "top-center") y = anchorY;
  x = clamp(x, EDGE_MIN, EDGE_MAX - w);
  y = clamp(y, EDGE_MIN, EDGE_MAX - h);
  return { x, y, w, h };
}

function candidatePositions(anchor: AnchorResult, relation: MotifRelation): Array<{ x: number; y: number }> {
  const positions: Array<{ x: number; y: number }> = [{ x: anchor.x, y: anchor.y }];
  const dir = relationDirection(relation);
  for (let step = 1; step <= RELATION_RETRIES; step += 1) {
    positions.push({ x: anchor.x + dir.dx * RELATION_STEP * step, y: anchor.y + dir.dy * RELATION_STEP * step });
  }
  // Lateral offsets along the perpendicular axis.
  const perpX = dir.dy !== 0 ? 1 : 0;
  const perpY = dir.dx !== 0 ? 1 : 0;
  for (const sign of [1, -1]) {
    positions.push({ x: anchor.x + perpX * 0.06 * sign + dir.dx * RELATION_STEP, y: anchor.y + perpY * 0.06 * sign + dir.dy * RELATION_STEP });
  }
  // Opposite side of the canvas as the last resort blank region.
  positions.push({ x: 1 - anchor.x, y: 1 - anchor.y });
  return positions;
}

function tryPlace(def: MotifDef, relation: MotifRelation, anchor: AnchorResult, bounds: Rect, grid: OccupancyGrid): MotifPlacement | null {
  if (!def.relations.includes(relation)) return null;
  const scale = motifScale(def, bounds);
  for (const position of candidatePositions(anchor, relation)) {
    const rect = rectAt(def, scale, position.x, position.y);
    if (grid.overlapRatio(rect) > MAX_OVERLAP) continue;
    return { motif: def.id, category: def.category, relation, scale, ...rect, rect };
  }
  return null;
}

function alternativeMotifs(primary: MotifDef, relation: MotifRelation): MotifDef[] {
  const sameCategory = MOTIF_DEFS.filter((def) => def.id !== primary.id && def.category === primary.category && def.relations.includes(relation));
  const others = MOTIF_DEFS.filter((def) => def.id !== primary.id && def.category !== primary.category && def.relations.includes(relation));
  return [...sameCategory, ...others];
}

/**
 * Places a motif relative to an anchor while avoiding existing ink. Tries the anchor position first,
 * then relation-direction offsets, lateral offsets, the opposite canvas side, and finally a same-category
 * alternative motif. Returns null when every candidate would cover too much ink (caller observes instead).
 */
export function placeMotif(input: PlaceMotifInput): MotifPlacement | null {
  const primary = getMotifDef(input.motif) ?? MOTIF_DEFS.find((def) => def.relations.includes(input.relation)) ?? null;
  if (!primary) return null;
  const direct = tryPlace(primary, input.relation, input.anchor, input.bounds, input.grid);
  if (direct) return direct;
  for (const alternative of alternativeMotifs(primary, input.relation)) {
    const placement = tryPlace(alternative, input.relation, input.anchor, input.bounds, input.grid);
    if (placement) return placement;
  }
  return null;
}
