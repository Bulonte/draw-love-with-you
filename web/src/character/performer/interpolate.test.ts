import { describe, expect, it } from "vitest";
import { blendFrames, ease, gazeToward, idleFrame, sampleClip } from "./interpolate.js";
import { getActionClip } from "../clips.js";

describe("interpolate", () => {
  it("samples the first and last keyframes exactly", () => {
    const clip = getActionClip("TILT_HEAD")!;
    const first = sampleClip(clip, 0);
    const last = sampleClip(clip, 1);
    expect(first.body.tilt).toBe(0);
    expect(last.body.tilt).toBeCloseTo(0.1, 6);
    expect(last.progress).toBe(1);
  });

  it("clamps progress outside [0,1]", () => {
    const clip = getActionClip("HAPPY_SMALL")!;
    expect(sampleClip(clip, -2).progress).toBe(0);
    expect(sampleClip(clip, 3).progress).toBe(1);
  });

  it("applies easing curves", () => {
    expect(ease("linear", 0.5)).toBe(0.5);
    expect(ease("easeInOut", 0.5)).toBeCloseTo(0.5, 6);
    expect(ease("easeOut", 0.5)).toBeGreaterThan(0.5);
    expect(ease("spring", 0)).toBe(0);
    expect(ease("spring", 1)).toBe(1);
    expect(ease("easeInOut", -1)).toBe(0);
    expect(ease("easeInOut", 2)).toBe(1);
  });

  it("produces deterministic variants within +-10% of the base amplitude", () => {
    const clip = getActionClip("HAPPY_SMALL")!;
    const base = sampleClip(clip, 0.4, 0);
    const variantA = sampleClip(clip, 0.4, 1);
    const variantA2 = sampleClip(clip, 0.4, 1);
    expect(variantA).toEqual(variantA2);
    expect(Math.abs(variantA.position.y)).toBeGreaterThanOrEqual(Math.abs(base.position.y) * 0.89);
    expect(Math.abs(variantA.position.y)).toBeLessThanOrEqual(Math.abs(base.position.y) * 1.11);
  });

  it("overrides gaze with a direction toward the target point", () => {
    const clip = getActionClip("LOOK_AT_DRAWING")!;
    const frame = sampleClip(clip, 0.5, 0, { point: { x: 0.8, y: 0.5 }, origin: { x: 0.2, y: 0.5 } });
    expect(frame.gaze.x).toBeCloseTo(1, 6);
    expect(frame.gaze.y).toBeCloseTo(0, 6);
    const diagonal = gazeToward({ point: { x: 1, y: 1 }, origin: { x: 0, y: 0 } });
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2, 6);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it("keeps pencil visibility as a step value", () => {
    const clip = getActionClip("WAIT_FOR_PLAYER")!;
    expect(sampleClip(clip, 0).pencil.visible).toBe(false);
    expect(sampleClip(clip, 1).pencil.visible).toBe(false);
    const draw = getActionClip("DRAW_ON_OWN_LAYER")!;
    expect(sampleClip(draw, 0.5).pencil.visible).toBe(true);
  });

  it("blends frames linearly for interrupt transitions", () => {
    const from = idleFrame();
    from.rightArm = 10;
    const to = idleFrame();
    const mid = blendFrames(from, to, 0.5);
    expect(mid.rightArm).toBeCloseTo(5, 6);
    expect(blendFrames(from, to, 2).rightArm).toBe(0);
  });
});
