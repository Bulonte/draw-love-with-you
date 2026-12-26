import type { MotifDef, MotifPoint, MotifStrokeDef, MotifVariant } from "./types.js";
import { ANIMAL_MOTIFS } from "./animal.js";
import { OBJECT_MOTIFS } from "./object.js";
import { PLANT_MOTIFS } from "./plant.js";
import { SKY_MOTIFS } from "./sky.js";

export const MOTIF_DEFS: readonly MotifDef[] = [
  ...SKY_MOTIFS,
  ...PLANT_MOTIFS,
  ...OBJECT_MOTIFS,
  ...ANIMAL_MOTIFS,
];

function hashSeed(seed: number, strokeIndex: number, pointIndex: number): number {
  let x = (seed ^ Math.imul(strokeIndex + 1, 0x9e3779b1) ^ Math.imul(pointIndex + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 0xffffffff;
}

function transformPoint(p: MotifPoint, variant: MotifVariant): { x: number; y: number } {
  let x = variant.mirror ? 1 - p[0] : p[0];
  let y = p[1];
  x = (x - 0.5) * variant.scaleX + 0.5;
  y = (y - 0.5) * variant.scaleY + 0.5;
  const dx = x - 0.5;
  const dy = y - 0.5;
  const cos = Math.cos(variant.rotate);
  const sin = Math.sin(variant.rotate);
  return {
    x: 0.5 + dx * cos - dy * sin,
    y: 0.5 + dx * sin + dy * cos,
  };
}

function wobblePoints(
  points: readonly MotifPoint[],
  variant: MotifVariant,
  strokeIndex: number,
): Array<{ x: number; y: number }> {
  const base = points.map((p) => transformPoint(p, variant));
  const amplitude = variant.jitter * 0.5;
  return base.map((p, index) => {
    if (index === 0 || index === base.length - 1) {
      return { x: round4(p.x), y: round4(p.y) };
    }
    const prev = base[index - 1]!;
    const next = base[index + 1]!;
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = -ty / len;
    const ny = tx / len;
    const offset = (hashSeed(variant.seed, strokeIndex, index) - 0.5) * 2 * amplitude;
    return { x: round4(p.x + nx * offset), y: round4(p.y + ny * offset) };
  });
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function resolveMotifStrokes(def: MotifDef, variantIndex = 0): Array<{
  order: number;
  width: number;
  style: MotifStrokeDef["style"];
  points: Array<{ x: number; y: number }>;
}> {
  const variant = def.variants[((variantIndex % def.variants.length) + def.variants.length) % def.variants.length]!;
  const ordered = [...def.strokes].sort((a, b) => a.order - b.order);
  return ordered.map((stroke, index) => ({
    order: stroke.order,
    width: stroke.width,
    style: stroke.style,
    points: wobblePoints(stroke.points, variant, index),
  }));
}

export function getMotifDef(id: string): MotifDef | undefined {
  return MOTIF_DEFS.find((def) => def.id === id);
}
