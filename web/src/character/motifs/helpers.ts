import type { MotifDef, MotifPoint, MotifStyle } from "./types.js";

export const BG: MotifStyle = "blue-gray";
export const GS: MotifStyle = "graphite-soft";

export function stroke(order: number, width: number, style: MotifStyle, points: readonly MotifPoint[]) {
  return { order, width, style, points };
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function circle(cx: number, cy: number, rx: number, ry: number, count = 12): MotifPoint[] {
  return Array.from({ length: count + 1 }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    return [round(cx + Math.cos(angle) * rx), round(cy + Math.sin(angle) * ry)] as MotifPoint;
  });
}

export const VARIANTS_2 = [
  { seed: 11, jitter: 0.02, mirror: false, rotate: -0.04, scaleX: 0.97, scaleY: 1.03 },
  { seed: 29, jitter: 0.025, mirror: true, rotate: 0.05, scaleX: 1.03, scaleY: 0.96 },
] as const;

export const VARIANTS_3 = [
  ...VARIANTS_2,
  { seed: 47, jitter: 0.03, mirror: false, rotate: 0.02, scaleX: 1, scaleY: 0.95 },
] as const;

export function allMotifIds(defs: readonly MotifDef[]): string[] {
  return defs.map((def) => def.id);
}
