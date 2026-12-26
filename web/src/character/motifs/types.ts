/** Hand-authored doodle motif library types. Coordinates are local normalized [0,1] x [0,1]. */

export const MOTIF_CATEGORIES = ["sky", "plant", "animal", "object", "weather", "mark"] as const;
export type MotifCategory = (typeof MOTIF_CATEGORIES)[number];

export const MOTIF_RELATIONS = ["above", "below", "left", "right", "inside", "on"] as const;
export type MotifRelation = (typeof MOTIF_RELATIONS)[number];

export const MOTIF_ANCHORS = ["center", "bottom-center", "top-center"] as const;
export type MotifAnchor = (typeof MOTIF_ANCHORS)[number];

export const MOTIF_STYLES = ["blue-gray", "graphite-soft"] as const;
export type MotifStyle = (typeof MOTIF_STYLES)[number];

export type MotifPoint = readonly [number, number];

export interface MotifStrokeDef {
  /** Draw order; lower numbers are drawn first. */
  order: number;
  width: number;
  style: MotifStyle;
  points: readonly MotifPoint[];
}

/** A variant transforms the base strokes deterministically instead of duplicating point data. */
export interface MotifVariant {
  seed: number;
  /** Max perpendicular wobble as a fraction of motif size. */
  jitter: number;
  mirror: boolean;
  /** Radians around the local center (0.5, 0.5). */
  rotate: number;
  scaleX: number;
  scaleY: number;
}

export interface MotifDef {
  id: string;
  category: MotifCategory;
  /** Base size in canvas-normalized units (square reference canvas). */
  size: { readonly w: number; readonly h: number };
  anchor: MotifAnchor;
  relations: readonly MotifRelation[];
  strokes: readonly MotifStrokeDef[];
  variants: readonly MotifVariant[];
}

export interface ResolvedMotifStroke {
  order: number;
  width: number;
  style: MotifStyle;
  points: Array<{ x: number; y: number }>;
}
