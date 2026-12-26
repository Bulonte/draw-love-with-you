import type { CharacterActionId } from "../../shared/contracts.js";

export interface Keyframe<T> { t: number; value: T; }

export type ClipEasing = "linear" | "easeInOut" | "easeOut" | "spring";

export type ClipSoundCue = "pencil-tap" | "pencil-place" | "paper-slide" | "soft-step" | "paper-rustle" | "pencil-lift";

export interface ActionClip {
  id: CharacterActionId;
  /** Allowed duration range in ms; always inside 200..5000. */
  durationMs: [min: number, max: number];
  requiresTarget: "none" | "drawing" | "point";
  tracks: {
    /** Normalized offset relative to the idle spot ([-0.2, 0.2]). */
    position?: Keyframe<{ x: number; y: number }>[];
    body?: Keyframe<{ tilt: number; bob: number; squash: number }>[];
    /** -1..1 direction; overridden by targetPoint when provided. */
    gaze?: Keyframe<{ x: number; y: number }>[];
    /** Arm angle in degrees around the shoulder pivot. */
    leftArm?: Keyframe<number>[];
    rightArm?: Keyframe<number>[];
    pencil?: Keyframe<{ visible: boolean; angle: number }>[];
  };
  easing: ClipEasing;
  sound?: Array<{ cue: ClipSoundCue; at: number }>;
  variants: 1 | 2 | 3;
}

export interface ClipFrame {
  progress: number;
  position: { x: number; y: number };
  body: { tilt: number; bob: number; squash: number };
  gaze: { x: number; y: number };
  leftArm: number;
  rightArm: number;
  pencil: { visible: boolean; angle: number };
}

export interface GazeTarget {
  /** Target point in normalized canvas coordinates. */
  point: { x: number; y: number };
  /** Character screen position in normalized canvas coordinates. */
  origin: { x: number; y: number };
}

const IDLE_FRAME: Omit<ClipFrame, "progress"> = {
  position: { x: 0, y: 0 },
  body: { tilt: 0, bob: 0, squash: 0 },
  gaze: { x: 0.2, y: 0 },
  leftArm: 0,
  rightArm: 0,
  pencil: { visible: false, angle: 0 },
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function ease(kind: ClipEasing, t: number): number {
  const x = clamp01(t);
  switch (kind) {
    case "linear": return x;
    case "easeInOut": return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case "easeOut": return 1 - (1 - x) * (1 - x);
    case "spring": {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      return 1 - Math.exp(-6 * x) * Math.cos(9 * x);
    }
    default: return x;
  }
}

function lerp(a: number, b: number, ratio: number): number {
  return a + (b - a) * ratio;
}

function variantFactor(variantSeed: number, salt: number): number {
  let x = (Math.imul(variantSeed | 0, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  const unit = ((x ^ (x >>> 16)) >>> 0) / 0xffffffff;
  return 0.9 + unit * 0.2; // +-10%
}

function sampleNumber(track: readonly Keyframe<number>[] | undefined, progress: number, easing: ClipEasing, fallback: number): number {
  if (!track || track.length === 0) return fallback;
  if (track.length === 1) return track[0]!.value;
  if (progress <= track[0]!.t) return track[0]!.value;
  const last = track[track.length - 1]!;
  if (progress >= last.t) return last.value;
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1]!;
    const current = track[index]!;
    if (progress > current.t) continue;
    const span = current.t - previous.t;
    const local = span > 0 ? (progress - previous.t) / span : 1;
    return lerp(previous.value, current.value, ease(easing, local));
  }
  return last.value;
}

function samplePair(track: readonly Keyframe<{ x: number; y: number }>[] | undefined, progress: number, easing: ClipEasing, fallback: { x: number; y: number }): { x: number; y: number } {
  if (!track || track.length === 0) return { ...fallback };
  if (track.length === 1) return { ...track[0]!.value };
  if (progress <= track[0]!.t) return { ...track[0]!.value };
  const last = track[track.length - 1]!;
  if (progress >= last.t) return { ...last.value };
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1]!;
    const current = track[index]!;
    if (progress > current.t) continue;
    const span = current.t - previous.t;
    const local = span > 0 ? (progress - previous.t) / span : 1;
    const ratio = ease(easing, local);
    return { x: lerp(previous.value.x, current.value.x, ratio), y: lerp(previous.value.y, current.value.y, ratio) };
  }
  return { ...last.value };
}

function sampleBody(track: readonly Keyframe<{ tilt: number; bob: number; squash: number }>[] | undefined, progress: number, easing: ClipEasing, fallback: ClipFrame["body"]): ClipFrame["body"] {
  if (!track || track.length === 0) return { ...fallback };
  if (track.length === 1) return { ...track[0]!.value };
  if (progress <= track[0]!.t) return { ...track[0]!.value };
  const last = track[track.length - 1]!;
  if (progress >= last.t) return { ...last.value };
  for (let index = 1; index < track.length; index += 1) {
    const previous = track[index - 1]!;
    const current = track[index]!;
    if (progress > current.t) continue;
    const span = current.t - previous.t;
    const local = span > 0 ? (progress - previous.t) / span : 1;
    const ratio = ease(easing, local);
    return {
      tilt: lerp(previous.value.tilt, current.value.tilt, ratio),
      bob: lerp(previous.value.bob, current.value.bob, ratio),
      squash: lerp(previous.value.squash, current.value.squash, ratio),
    };
  }
  return { ...last.value };
}

function samplePencil(track: readonly Keyframe<{ visible: boolean; angle: number }>[] | undefined, progress: number, easing: ClipEasing, fallback: { visible: boolean; angle: number }): { visible: boolean; angle: number } {
  if (!track || track.length === 0) return { ...fallback };
  // Visibility is a step value: the latest keyframe at or before the current progress wins.
  let visible = track[0]!.value.visible;
  for (const keyframe of track) {
    if (keyframe.t <= progress) visible = keyframe.value.visible;
    else break;
  }
  const angleTrack = track.map((keyframe) => ({ t: keyframe.t, value: keyframe.value.angle }));
  return { visible, angle: sampleNumber(angleTrack, progress, easing, fallback.angle) };
}

/** Direction vector from the character to a target point, clamped to the unit box [-1, 1]. */
export function gazeToward(target: GazeTarget): { x: number; y: number } {
  const dx = target.point.x - target.origin.x;
  const dy = target.point.y - target.origin.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return { x: 0, y: 0 };
  return { x: Math.max(-1, Math.min(1, dx / length)), y: Math.max(-1, Math.min(1, dy / length)) };
}

/**
 * Samples an ActionClip at progress 0..1. Pure and deterministic: the same clip, progress and
 * variantSeed always produce the same frame. `variants` > 1 applies a reproducible +-10% amplitude
 * perturbation; `target` overrides the gaze track with a direction toward the given canvas point.
 */
export function sampleClip(clip: ActionClip, progress: number, variantSeed = 0, target?: GazeTarget): ClipFrame {
  const p = clamp01(progress);
  const variantSalt = variantSeed % Math.max(1, clip.variants);
  const body = sampleBody(clip.tracks.body, p, clip.easing, IDLE_FRAME.body);
  const position = samplePair(clip.tracks.position, p, clip.easing, IDLE_FRAME.position);
  const leftArm = sampleNumber(clip.tracks.leftArm, p, clip.easing, IDLE_FRAME.leftArm);
  const rightArm = sampleNumber(clip.tracks.rightArm, p, clip.easing, IDLE_FRAME.rightArm);
  const pencil = samplePencil(clip.tracks.pencil, p, clip.easing, IDLE_FRAME.pencil);
  let gaze = samplePair(clip.tracks.gaze, p, clip.easing, IDLE_FRAME.gaze);
  if (target) gaze = gazeToward(target);
  if (clip.variants > 1 && variantSalt > 0) {
    const scalePosition = variantFactor(variantSeed, variantSalt);
    const scaleArms = variantFactor(variantSeed, variantSalt + 17);
    position.x *= scalePosition;
    position.y *= scalePosition;
    body.bob *= scalePosition;
    body.tilt *= variantFactor(variantSeed, variantSalt + 5);
    return { progress: p, position, body, gaze, leftArm: leftArm * scaleArms, rightArm: rightArm * scaleArms, pencil: { visible: pencil.visible, angle: pencil.angle * scaleArms } };
  }
  return { progress: p, position, body, gaze, leftArm, rightArm, pencil };
}

export function idleFrame(progress = 0): ClipFrame {
  return { progress, ...IDLE_FRAME, position: { ...IDLE_FRAME.position }, body: { ...IDLE_FRAME.body }, gaze: { ...IDLE_FRAME.gaze }, pencil: { ...IDLE_FRAME.pencil } };
}

/** Linear blend between two frames, used for the ~200ms interrupt return to idle. */
export function blendFrames(from: ClipFrame, to: ClipFrame, ratio: number): ClipFrame {
  const r = clamp01(ratio);
  return {
    progress: to.progress,
    position: { x: lerp(from.position.x, to.position.x, r), y: lerp(from.position.y, to.position.y, r) },
    body: { tilt: lerp(from.body.tilt, to.body.tilt, r), bob: lerp(from.body.bob, to.body.bob, r), squash: lerp(from.body.squash, to.body.squash, r) },
    gaze: { x: lerp(from.gaze.x, to.gaze.x, r), y: lerp(from.gaze.y, to.gaze.y, r) },
    leftArm: lerp(from.leftArm, to.leftArm, r),
    rightArm: lerp(from.rightArm, to.rightArm, r),
    pencil: { visible: to.pencil.visible, angle: lerp(from.pencil.angle, to.pencil.angle, r) },
  };
}
