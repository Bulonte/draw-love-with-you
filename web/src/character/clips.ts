import type { ActionClip } from "./performer/interpolate.js";

/**
 * 20 hand-tuned ActionClips keyed by the frozen CharacterActionId whitelist.
 * Tracks are normalized: position is an offset from the idle spot ([-0.2, 0.2] of the character layer),
 * body.tilt is radians, gaze is a direction vector in [-1, 1], arm angles are degrees around the shoulder,
 * and sound.at is clip progress 0..1.
 */
export const ACTION_CLIPS: readonly ActionClip[] = [
  {
    id: "IDLE",
    durationMs: [2400, 2400],
    requiresTarget: "none",
    easing: "easeInOut",
    variants: 2,
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: 0.01, bob: -0.012, squash: 0.01 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.25, y: 0.05 } }, { t: 0.55, value: { x: 0.35, y: 0.05 } }, { t: 0.8, value: { x: 0.15, y: 0.05 } }, { t: 1, value: { x: 0.25, y: 0.05 } }],
      leftArm: [{ t: 0, value: 0 }, { t: 0.5, value: 2 }, { t: 1, value: 0 }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.5, value: -2 }, { t: 1, value: 0 }],
    },
  },
  {
    id: "LOOK_AT_POINTER",
    durationMs: [2400, 2400],
    requiresTarget: "point",
    easing: "easeInOut",
    variants: 2,
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.015, bob: -0.008, squash: 0 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.4, y: 0.2 } }, { t: 0.5, value: { x: 0.55, y: 0.1 } }, { t: 1, value: { x: 0.4, y: 0.2 } }],
    },
  },
  {
    id: "LOOK_AT_DRAWING",
    durationMs: [600, 1200],
    requiresTarget: "drawing",
    easing: "easeOut",
    variants: 2,
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.6, value: { tilt: -0.02, bob: -0.004, squash: 0 } }, { t: 1, value: { tilt: 0.01, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 0.5, value: { x: 0.5, y: 0.2 } }, { t: 1, value: { x: 0.5, y: 0.2 } }],
      leftArm: [{ t: 0, value: 0 }, { t: 1, value: 2 }],
    },
  },
  {
    id: "APPROACH_DRAWING",
    durationMs: [500, 900],
    requiresTarget: "point",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "soft-step", at: 0.4 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 1, value: { x: 0.08, y: -0.04 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.03, bob: -0.01, squash: -0.01 } }, { t: 1, value: { tilt: -0.02, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 1, value: { x: 0.6, y: 0.15 } }],
    },
  },
  {
    id: "LEAN_IN",
    durationMs: [400, 700],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "paper-rustle", at: 0.3 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 1, value: { x: 0.03, y: -0.02 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 1, value: { tilt: -0.04, bob: -0.01, squash: 0.05 } }],
    },
  },
  {
    id: "TILT_HEAD",
    durationMs: [400, 800],
    requiresTarget: "drawing",
    easing: "spring",
    variants: 3,
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.45, value: { tilt: 0.14, bob: -0.004, squash: 0 } }, { t: 0.8, value: { tilt: 0.11, bob: 0, squash: 0 } }, { t: 1, value: { tilt: 0.1, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 1, value: { x: 0.45, y: 0.25 } }],
    },
  },
  {
    id: "HESITATE",
    durationMs: [600, 1000],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-lift", at: 0.3 }],
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.35, value: { tilt: 0.02, bob: 0.006, squash: -0.01 } }, { t: 0.7, value: { tilt: -0.02, bob: 0.006, squash: -0.01 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.35, value: -8 }, { t: 0.65, value: -3 }, { t: 1, value: 0 }],
      pencil: [{ t: 0, value: { visible: true, angle: -4 } }, { t: 0.4, value: { visible: true, angle: -8 } }, { t: 0.75, value: { visible: true, angle: -2 } }, { t: 1, value: { visible: true, angle: 0 } }],
      gaze: [{ t: 0, value: { x: 0.4, y: 0.1 } }, { t: 0.5, value: { x: 0.3, y: 0.3 } }, { t: 1, value: { x: 0.4, y: 0.1 } }],
    },
  },
  {
    id: "TRY_USE_DRAWING",
    durationMs: [1200, 2200],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-tap", at: 0.08 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.4, value: { x: 0.05, y: -0.02 } }, { t: 1, value: { x: 0.05, y: -0.02 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.4, value: { tilt: -0.03, bob: 0, squash: 0.02 } }, { t: 0.8, value: { tilt: -0.03, bob: -0.004, squash: 0.02 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.35, value: 10 }, { t: 0.6, value: 2 }, { t: 0.85, value: 12 }, { t: 1, value: 0 }],
      pencil: [{ t: 0, value: { visible: true, angle: 0 } }, { t: 0.35, value: { visible: true, angle: 6 } }, { t: 0.6, value: { visible: true, angle: -2 } }, { t: 0.85, value: { visible: true, angle: 6 } }, { t: 1, value: { visible: true, angle: 0 } }],
    },
  },
  {
    id: "IMITATE_STROKE",
    durationMs: [800, 1500],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-tap", at: 0.15 }, { cue: "pencil-tap", at: 0.7 }],
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.3, value: { tilt: 0.08, bob: 0, squash: 0 } }, { t: 0.65, value: { tilt: -0.04, bob: 0, squash: 0.02 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.3, value: 8 }, { t: 0.7, value: 14 }, { t: 1, value: 0 }],
      pencil: [{ t: 0, value: { visible: true, angle: 0 } }, { t: 0.5, value: { visible: true, angle: 5 } }, { t: 1, value: { visible: true, angle: 0 } }],
      gaze: [{ t: 0, value: { x: 0.4, y: 0 } }, { t: 0.3, value: { x: 0.5, y: 0.3 } }, { t: 0.7, value: { x: 0.4, y: 0.2 } }, { t: 1, value: { x: 0.4, y: 0 } }],
    },
  },
  {
    id: "DRAW_ON_OWN_LAYER",
    durationMs: [1200, 2200],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-tap", at: 0.05 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.25, value: { x: 0.05, y: -0.02 } }, { t: 1, value: { x: 0.05, y: -0.02 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.25, value: { tilt: -0.02, bob: 0, squash: 0.02 } }, { t: 0.9, value: { tilt: -0.02, bob: -0.004, squash: 0.02 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.2, value: 12 }, { t: 0.5, value: 4 }, { t: 0.8, value: 12 }, { t: 1, value: 0 }],
      pencil: [{ t: 0, value: { visible: true, angle: 0 } }, { t: 0.3, value: { visible: true, angle: 8 } }, { t: 0.6, value: { visible: true, angle: -4 } }, { t: 1, value: { visible: true, angle: 0 } }],
    },
  },
  {
    id: "PICK_UP_DRAWING",
    durationMs: [500, 800],
    requiresTarget: "drawing",
    easing: "easeOut",
    variants: 2,
    sound: [{ cue: "paper-slide", at: 0.45 }],
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: 0.05, bob: 0.01, squash: 0 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      leftArm: [{ t: 0, value: 0 }, { t: 0.5, value: 12 }, { t: 1, value: 4 }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.5, value: 10 }, { t: 1, value: 3 }],
    },
  },
  {
    id: "PUT_DOWN_DRAWING",
    durationMs: [500, 800],
    requiresTarget: "drawing",
    easing: "easeOut",
    variants: 2,
    sound: [{ cue: "paper-slide", at: 0.5 }],
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.02, bob: 0.012, squash: 0 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      leftArm: [{ t: 0, value: 4 }, { t: 0.5, value: 10 }, { t: 1, value: 0 }],
      rightArm: [{ t: 0, value: 3 }, { t: 0.5, value: 8 }, { t: 1, value: 0 }],
    },
  },
  {
    id: "PUSH_DRAWING_TO_PLAYER",
    durationMs: [600, 900],
    requiresTarget: "drawing",
    easing: "easeOut",
    variants: 2,
    sound: [{ cue: "paper-slide", at: 0.4 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.55, value: { x: 0.09, y: -0.01 } }, { t: 1, value: { x: 0.04, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.05, bob: 0, squash: 0.02 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      leftArm: [{ t: 0, value: 0 }, { t: 0.5, value: 18 }, { t: 1, value: 4 }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.5, value: 16 }, { t: 1, value: 4 }],
    },
  },
  {
    id: "HIDE_OWN_DRAWING",
    durationMs: [500, 800],
    requiresTarget: "drawing",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "paper-rustle", at: 0.35 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.5, value: { x: 0.07, y: 0.01 } }, { t: 1, value: { x: 0, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: 0.07, bob: 0.01, squash: -0.02 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.2, y: 0 } }, { t: 0.5, value: { x: 0.1, y: 0.3 } }, { t: 1, value: { x: 0.2, y: 0 } }],
    },
  },
  {
    id: "INVITE_PLAYER",
    durationMs: [700, 1200],
    requiresTarget: "point",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-place", at: 0.5 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.5, value: { x: 0.04, y: -0.01 } }, { t: 1, value: { x: 0.02, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.03, bob: -0.008, squash: 0.01 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.5, value: 16 }, { t: 1, value: 8 }],
      pencil: [{ t: 0, value: { visible: true, angle: 0 } }, { t: 0.5, value: { visible: true, angle: 10 } }, { t: 1, value: { visible: true, angle: 6 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0.1 } }, { t: 0.5, value: { x: 0.5, y: 0.3 } }, { t: 1, value: { x: 0.4, y: 0.2 } }],
    },
  },
  {
    id: "HAPPY_SMALL",
    durationMs: [500, 800],
    requiresTarget: "none",
    easing: "spring",
    variants: 3,
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.4, value: { x: 0, y: -0.05 } }, { t: 1, value: { x: 0, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.35, value: { tilt: 0.05, bob: -0.02, squash: 0.05 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      leftArm: [{ t: 0, value: 0 }, { t: 0.4, value: 14 }, { t: 1, value: 0 }],
      rightArm: [{ t: 0, value: 0 }, { t: 0.4, value: 14 }, { t: 1, value: 0 }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 0.5, value: { x: 0.4, y: -0.2 } }, { t: 1, value: { x: 0.3, y: 0 } }],
    },
  },
  {
    id: "SAD_SMALL",
    durationMs: [700, 1000],
    requiresTarget: "none",
    easing: "easeInOut",
    variants: 2,
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.5, value: { x: 0, y: 0.025 } }, { t: 1, value: { x: 0, y: 0.01 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: -0.04, bob: 0.02, squash: -0.04 } }, { t: 1, value: { tilt: -0.02, bob: 0.012, squash: -0.03 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 0.5, value: { x: 0.1, y: 0.6 } }, { t: 1, value: { x: 0.1, y: 0.5 } }],
    },
  },
  {
    id: "REFUSE_GENTLY",
    durationMs: [600, 900],
    requiresTarget: "none",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "soft-step", at: 0.3 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.5, value: { x: -0.05, y: 0 } }, { t: 1, value: { x: -0.03, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.3, value: { tilt: 0.08, bob: 0, squash: 0 } }, { t: 0.55, value: { tilt: -0.08, bob: 0, squash: 0 } }, { t: 0.8, value: { tilt: 0.04, bob: 0, squash: 0 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0 } }, { t: 1, value: { x: 0.1, y: 0.2 } }],
    },
  },
  {
    id: "WAIT_FOR_PLAYER",
    durationMs: [1200, 2600],
    requiresTarget: "none",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "pencil-place", at: 0.1 }],
    tracks: {
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.5, value: { tilt: 0.01, bob: -0.008, squash: 0.01 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.35, y: 0.1 } }, { t: 0.5, value: { x: 0.45, y: 0.15 } }, { t: 1, value: { x: 0.35, y: 0.1 } }],
      pencil: [{ t: 0, value: { visible: false, angle: 0 } }, { t: 1, value: { visible: false, angle: 0 } }],
    },
  },
  {
    id: "SIT_WITH_PLAYER",
    durationMs: [900, 1500],
    requiresTarget: "none",
    easing: "easeInOut",
    variants: 2,
    sound: [{ cue: "soft-step", at: 0.25 }],
    tracks: {
      position: [{ t: 0, value: { x: 0, y: 0 } }, { t: 0.6, value: { x: 0.06, y: 0.02 } }, { t: 0.85, value: { x: 0.05, y: 0.02 } }, { t: 1, value: { x: 0, y: 0 } }],
      body: [{ t: 0, value: { tilt: 0, bob: 0, squash: 0 } }, { t: 0.6, value: { tilt: -0.02, bob: 0.02, squash: -0.03 } }, { t: 0.85, value: { tilt: -0.02, bob: 0.015, squash: -0.03 } }, { t: 1, value: { tilt: 0, bob: 0, squash: 0 } }],
      gaze: [{ t: 0, value: { x: 0.3, y: 0.1 } }, { t: 0.7, value: { x: 0.4, y: 0.2 } }, { t: 0.9, value: { x: 0.35, y: 0.2 } }, { t: 1, value: { x: 0.3, y: 0.1 } }],
      pencil: [{ t: 0, value: { visible: false, angle: 0 } }, { t: 1, value: { visible: false, angle: 0 } }],
    },
  },
];

const CLIPS_BY_ID = new Map<string, ActionClip>(ACTION_CLIPS.map((clip) => [clip.id, clip]));

export function getActionClip(id: string): ActionClip | undefined {
  return CLIPS_BY_ID.get(id);
}

/** Duration for a clip given a requested duration: clamped into the clip's allowed range. */
export function clipDuration(clip: ActionClip, requestedMs?: number): number {
  const [min, max] = clip.durationMs;
  const value = requestedMs === undefined || !Number.isFinite(requestedMs) ? (min + max) / 2 : requestedMs;
  return Math.round(Math.min(max, Math.max(min, value)));
}
