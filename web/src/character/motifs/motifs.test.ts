import { describe, expect, it } from "vitest";
import { MOTIF_DEFS, getMotifDef, resolveMotifStrokes } from "./index.js";

describe("hand-drawn motif library", () => {
  it("contains the initial core motifs with unique ids", () => {
    const ids = MOTIF_DEFS.map((def) => def.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ["smoke", "sun", "cloud", "grass", "flower", "cat", "star", "hat"]) {
      expect(getMotifDef(id)).toBeDefined();
    }
    expect(MOTIF_DEFS.length).toBeGreaterThanOrEqual(20);
  });

  it("keeps every stroke point normalized and every motif multi-stroke", () => {
    for (const def of MOTIF_DEFS) {
      expect(def.size.w).toBeGreaterThan(0);
      expect(def.size.h).toBeGreaterThan(0);
      expect(def.size.w).toBeLessThanOrEqual(0.4);
      expect(def.size.h).toBeLessThanOrEqual(0.4);
      expect(def.relations.length).toBeGreaterThan(0);
      expect(def.variants.length).toBeGreaterThanOrEqual(2);
      expect(def.strokes.length).toBeGreaterThanOrEqual(1);

      for (const stroke of def.strokes) {
        expect(stroke.points.length).toBeGreaterThanOrEqual(2);
        expect(stroke.points.length).toBeLessThanOrEqual(24);
        expect(stroke.width).toBeGreaterThan(0);
        for (const [x, y] of stroke.points) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it("resolves deterministic wobble variants within canvas-safe bounds", () => {
    for (const def of MOTIF_DEFS) {
      for (let variantIndex = 0; variantIndex < def.variants.length; variantIndex += 1) {
        const first = resolveMotifStrokes(def, variantIndex);
        const second = resolveMotifStrokes(def, variantIndex);
        expect(second).toEqual(first);
        expect(first.map((stroke) => stroke.order)).toEqual(
          [...first].map((stroke) => stroke.order).sort((a, b) => a - b),
        );
        for (const stroke of first) {
          for (const point of stroke.points) {
            expect(point.x).toBeGreaterThanOrEqual(-0.02);
            expect(point.x).toBeLessThanOrEqual(1.02);
            expect(point.y).toBeGreaterThanOrEqual(-0.02);
            expect(point.y).toBeLessThanOrEqual(1.02);
          }
        }
      }
    }
  });
});
