import { RIG } from "../rig.js";
import { PART_ORDER, arePartsReady, getCharacterAssets, isImageReady, type PartName } from "../characterAssets.js";
import type { CharacterActionId } from "../../shared/contracts.js";
import type { ClipFrame, ClipSoundCue } from "./interpolate.js";
import { blendFrames, sampleClip } from "./interpolate.js";
import { clipDuration, getActionClip } from "../clips.js";

export interface PlayClipOptions {
  /** Normalized canvas target point (0..1) the character should look toward. */
  targetPoint?: { x: number; y: number };
  durationMs?: number;
  onSound?: (cue: ClipSoundCue) => void;
}

interface PlayingClip {
  id: CharacterActionId;
  startedAt: number;
  durationMs: number;
  targetPoint?: { x: number; y: number };
  onSound?: (cue: ClipSoundCue) => void;
  firedSounds: Set<number>;
  loop: boolean;
  variantSeed: number;
}

/** Character anchor in normalized canvas coordinates (matches CharacterVisual's layout). */
const ANCHOR = { x: 0.17, y: 0.72 } as const;
const INTERRUPT_BLEND_MS = 200;
const LOOPING_CLIPS: ReadonlySet<CharacterActionId> = new Set(["IDLE", "LOOK_AT_POINTER", "WAIT_FOR_PLAYER", "SIT_WITH_PLAYER"]);

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function rotateAround(context: CanvasRenderingContext2D, pivot: { x: number; y: number }, radians: number): void {
  context.translate(pivot.x, pivot.y);
  context.rotate(radians);
  context.translate(-pivot.x, -pivot.y);
}

/**
 * L1 keyframe performer. Samples an ActionClip every frame and draws the eight character parts
 * with per-part transforms (body bob/squash, head tilt around the neck, gaze pupils, arm rotation,
 * pencil). Returns false from render() when L1 is unavailable (parts not loaded, no Image, or
 * prefers-reduced-motion) so the caller can fall back to the L2 CharacterStagePerformance.
 */
export class CharacterPerformer {
  private current: PlayingClip | null = null;
  private idleStartedAt = nowMs();
  private lastFrame: ClipFrame | null = null;
  private interruptedFrom: ClipFrame | null = null;
  private interruptedAt = 0;
  private drawingTip: { x: number; y: number } | null = null;
  private readonly reducedMotion: boolean;

  public constructor() {
    this.reducedMotion = typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /** True when the L1 performer can render with loaded part images. */
  public isL1Available(): boolean {
    if (typeof Image === "undefined" || this.reducedMotion) return false;
    return arePartsReady(getCharacterAssets());
  }

  public getCurrentClip(): CharacterActionId | null {
    return this.current?.id ?? null;
  }

  public getIsPlaying(): boolean {
    return this.current !== null;
  }

  /** Starts an ActionClip. Looping clips keep looping until replaced or interrupted. */
  public play(clipId: CharacterActionId, options: PlayClipOptions = {}): boolean {
    const clip = getActionClip(clipId);
    if (!clip) return false;
    const loop = LOOPING_CLIPS.has(clipId);
    const fallbackDuration = (clip.durationMs[0] + clip.durationMs[1]) / 2;
    this.current = {
      id: clipId,
      startedAt: nowMs(),
      durationMs: clipDuration(clip, options.durationMs ?? (loop ? fallbackDuration : undefined)),
      targetPoint: options.targetPoint,
      onSound: options.onSound,
      firedSounds: new Set(),
      loop,
      variantSeed: variantSeedFor(clipId),
    };
    this.interruptedFrom = null;
    return true;
  }

  /** Smoothly returns to IDLE over ~200ms; leaves no dangling arm or half pencil. */
  public interrupt(): void {
    if (!this.current) return;
    const now = nowMs();
    this.interruptedFrom = this.lastFrame;
    this.interruptedAt = now;
    this.current = null;
    this.drawingTip = null;
    this.idleStartedAt = now;
  }

  /** While drawing, the current pen tip (normalized canvas coords) steers gaze and arm. */
  public setDrawingTip(tip: { x: number; y: number } | null): void {
    this.drawingTip = tip;
  }

  /** Current character anchor in normalized canvas coordinates. */
  public getAnchorNormalized(): { x: number; y: number } {
    return { ...ANCHOR };
  }

  /** Current frame for inspection/testing; advances timers for sound cues. */
  public currentFrame(time: number = nowMs()): ClipFrame {
    if (this.current) {
      const clip = getActionClip(this.current.id);
      if (clip) {
        const elapsed = Math.max(0, time - this.current.startedAt);
        const raw = this.current.loop
          ? (elapsed % this.current.durationMs) / this.current.durationMs
          : Math.min(1, elapsed / this.current.durationMs);
        // Symmetric in/out so a looping clip's first and last frames match.
        const progress = this.current.loop ? 0.5 - 0.5 * Math.cos(raw * Math.PI * 2) : raw;
        const target = this.current.targetPoint
          ? { point: this.current.targetPoint, origin: { ...ANCHOR } }
          : undefined;
        const frame = sampleClip(clip, progress, this.current.variantSeed, target);
        if (this.current.onSound) {
          const sounds = clip.sound ?? [];
          for (let index = 0; index < sounds.length; index += 1) {
            if (!this.current.firedSounds.has(index) && progress >= sounds[index]!.at) {
              this.current.firedSounds.add(index);
              this.current.onSound(sounds[index]!.cue);
            }
          }
        }
        if (this.drawingTip) {
          const dx = this.drawingTip.x - ANCHOR.x;
          const dy = this.drawingTip.y - ANCHOR.y;
          const length = Math.hypot(dx, dy) || 1;
          frame.gaze = { x: Math.max(-1, Math.min(1, dx / length)), y: Math.max(-1, Math.min(1, dy / length)) };
          frame.rightArm += Math.max(-10, Math.min(18, dy * 30));
        }
        this.lastFrame = frame;
        return frame;
      }
    }
    if (this.interruptedFrom) {
      const ratio = Math.min(1, (time - this.interruptedAt) / INTERRUPT_BLEND_MS);
      if (ratio < 1) return blendFrames(this.interruptedFrom, this.idleAt(time), ratio);
      this.interruptedFrom = null;
    }
    return this.idleAt(time);
  }

  private idleAt(time: number): ClipFrame {
    const idle = getActionClip("IDLE");
    if (!idle) {
      return {
        progress: 0,
        position: { x: 0, y: 0 },
        body: { tilt: 0, bob: 0, squash: 0 },
        gaze: { x: 0.2, y: 0 },
        leftArm: 0,
        rightArm: 0,
        pencil: { visible: false, angle: 0 },
      };
    }
    const cycle = idle.durationMs[0];
    const raw = (((time - this.idleStartedAt) % cycle) + cycle) % cycle / cycle;
    const progress = 0.5 - 0.5 * Math.cos(raw * Math.PI * 2);
    const frame = sampleClip(idle, progress, 0);
    this.lastFrame = frame;
    return frame;
  }

  /** Renders the current frame. Returns false when L1 is unavailable so the caller can use L2. */
  public render(context: CanvasRenderingContext2D, width: number, height: number, time: number): boolean {
    if (!this.isL1Available()) return false;
    const assets = getCharacterAssets();
    const frame = this.currentFrame(time);
    const maxWidth = Math.min(width * 0.31, 260);
    const maxHeight = Math.min(height * 0.55, 430);
    const scale = Math.min(maxWidth / RIG.canvas.w, maxHeight / RIG.canvas.h);
    const centerX = width * ANCHOR.x + frame.position.x * width;
    const centerY = height * ANCHOR.y + frame.position.y * height;
    const originX = -RIG.canvas.w / 2;
    const originY = -RIG.canvas.h * 0.52;

    context.save();
    context.translate(centerX, centerY + frame.body.bob * RIG.canvas.h);
    context.scale(scale, scale);
    context.translate(originX, originY);

    const drawPart = (name: PartName, transform?: () => void): void => {
      const image = assets.parts[name];
      if (!isImageReady(image)) return;
      context.save();
      transform?.();
      context.drawImage(image, 0, 0, RIG.canvas.w, RIG.canvas.h);
      context.restore();
    };

    const squash = (apply: () => void): void => {
      context.save();
      context.translate(RIG.origin.x, RIG.origin.y);
      context.scale(1 - frame.body.squash * 0.5, 1 + frame.body.squash);
      context.translate(-RIG.origin.x, -RIG.origin.y);
      apply();
      context.restore();
    };

    drawPart("leftLeg");
    drawPart("rightLeg");
    squash(() => drawPart("torso"));
    squash(() => drawPart("leftArm", () => rotateAround(context, RIG.leftShoulder, (frame.leftArm * Math.PI) / 180)));
    squash(() => drawPart("rightArm", () => rotateAround(context, RIG.rightShoulder, (frame.rightArm * Math.PI) / 180)));

    const headTilt = frame.body.tilt;
    const pupilDx = frame.gaze.x * RIG.maxPupilOffset;
    const pupilDy = frame.gaze.y * RIG.maxPupilOffset;
    drawPart("head", () => rotateAround(context, RIG.headPivot, headTilt));
    drawPart("leftEye", () => {
      rotateAround(context, RIG.headPivot, headTilt);
      context.translate(pupilDx, pupilDy);
    });
    drawPart("rightEye", () => {
      rotateAround(context, RIG.headPivot, headTilt);
      context.translate(pupilDx, pupilDy);
    });

    if (frame.pencil.visible) {
      const pencil = assets.pencils[1];
      if (isImageReady(pencil)) {
        const targetW = RIG.canvas.w * 0.28;
        const targetH = RIG.canvas.h * 0.09;
        context.save();
        context.translate(RIG.pencilGrip.x, RIG.pencilGrip.y);
        context.rotate(((frame.pencil.angle + frame.rightArm) * Math.PI) / 180);
        context.drawImage(
          pencil,
          RIG.pencilSprite.x, RIG.pencilSprite.y, RIG.pencilSprite.w, RIG.pencilSprite.h,
          -targetW * 0.55, -targetH * 0.5, targetW, targetH,
        );
        context.restore();
      }
    }
    context.restore();
    return true;
  }
}

function variantSeedFor(clipId: CharacterActionId): number {
  let hash = 0;
  for (let index = 0; index < clipId.length; index += 1) hash = (Math.imul(hash, 31) + clipId.charCodeAt(index)) | 0;
  return Math.abs(hash) % 3;
}

export { PART_ORDER };
