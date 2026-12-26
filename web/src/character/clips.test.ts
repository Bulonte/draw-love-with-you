import { describe, expect, it } from "vitest";
import { ACTION_CLIPS, clipDuration, getActionClip } from "./clips.js";
import { CHARACTER_ACTIONS } from "../shared/contracts.js";

describe("clips", () => {
  it("defines exactly one clip for each of the 20 whitelisted actions", () => {
    expect(ACTION_CLIPS).toHaveLength(20);
    const ids = new Set(ACTION_CLIPS.map((clip) => clip.id));
    for (const action of CHARACTER_ACTIONS) expect(ids.has(action)).toBe(true);
    for (const clip of ACTION_CLIPS) expect(CHARACTER_ACTIONS).toContain(clip.id);
  });

  it("keeps every clip duration inside 200..5000ms", () => {
    for (const clip of ACTION_CLIPS) {
      const [min, max] = clip.durationMs;
      expect(min).toBeGreaterThanOrEqual(200);
      expect(max).toBeLessThanOrEqual(5000);
      expect(min).toBeLessThanOrEqual(max);
    }
  });

  it("has monotonic keyframes in [0,1] and sound cues in [0,1]", () => {
    for (const clip of ACTION_CLIPS) {
      for (const track of Object.values(clip.tracks)) {
        if (!track) continue;
        let previous = -1;
        for (const keyframe of track) {
          expect(keyframe.t).toBeGreaterThanOrEqual(0);
          expect(keyframe.t).toBeLessThanOrEqual(1);
          expect(keyframe.t).toBeGreaterThanOrEqual(previous);
          previous = keyframe.t;
        }
      }
      for (const sound of clip.sound ?? []) {
        expect(sound.at).toBeGreaterThanOrEqual(0);
        expect(sound.at).toBeLessThanOrEqual(1);
      }
    }
  });

  it("clamps requested durations into the clip range", () => {
    const clip = getActionClip("TILT_HEAD")!;
    expect(clipDuration(clip, 10)).toBe(400);
    expect(clipDuration(clip, 10_000)).toBe(800);
    expect(clipDuration(clip, 600)).toBe(600);
    expect(clipDuration(clip, undefined)).toBeGreaterThanOrEqual(400);
    expect(getActionClip("NOT_AN_ACTION")).toBeUndefined();
  });

  it("keeps continuous clips looping with matching endpoints", () => {
    for (const id of ["WAIT_FOR_PLAYER", "SIT_WITH_PLAYER", "IDLE", "LOOK_AT_POINTER"] as const) {
      const clip = getActionClip(id)!;
      expect(clip.durationMs[0]).toBeGreaterThanOrEqual(900);
      for (const track of Object.values(clip.tracks)) {
        if (!track || track.length === 0) continue;
        expect(track[0]!.t).toBe(0);
        expect(track[track.length - 1]!.t).toBe(1);
        expect(track[0]!.value).toEqual(track[track.length - 1]!.value);
      }
    }
  });
});
