import { CharacterPerformer, type PlayClipOptions } from "./performer/CharacterPerformer.js";
import type { CharacterStagePerformance } from "./CharacterStagePerformance.js";
import type { CharacterActionId } from "../shared/contracts.js";

export type CharacterVisualState = "hidden" | "idle" | "observing" | "trying" | "interrupted";

/**
 * Single-instance character layer. Drives the L1 CharacterPerformer at 60fps (no 120ms throttle)
 * and falls back to the L2 CharacterStagePerformance (pose images) whenever L1 is unavailable
 * (parts not loaded, no Image, prefers-reduced-motion). Call dispose() on pagehide.
 */
export class CharacterVisual {
  private readonly context: CanvasRenderingContext2D;
  private animationFrame = 0;
  private state: CharacterVisualState = "idle";
  private disposed = false;
  private readonly performer = new CharacterPerformer();

  public constructor(private readonly canvas: HTMLCanvasElement, private readonly fallback: CharacterStagePerformance) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("character canvas 2d context is unavailable");
    this.context = context;
    this.fallback.setOnAssetsChanged(() => this.render(window.performance.now()));
    this.resize();
    window.addEventListener("resize", this.resize);
    this.animationFrame = requestAnimationFrame(this.animate);
  }

  public setState(state: CharacterVisualState): void {
    if (this.state === state) return;
    this.state = state;
    this.fallback.setCharacterState(state);
    if (state === "hidden" || state === "idle") this.performer.interrupt();
    this.render(performance.now());
  }

  /** Plays an ActionClip on the L1 performer. Returns false when L1 is unavailable. */
  public playClip(clipId: CharacterActionId, options?: PlayClipOptions): boolean {
    if (this.state === "hidden") return false;
    const played = this.performer.play(clipId, options);
    if (played) this.render(performance.now());
    return played;
  }

  public interruptPerformance(): void {
    this.performer.interrupt();
  }

  public setDrawingTip(tip: { x: number; y: number } | null): void {
    this.performer.setDrawingTip(tip);
  }

  public getPerformer(): CharacterPerformer {
    return this.performer;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.animationFrame);
    window.removeEventListener("resize", this.resize);
    this.performer.interrupt();
  }

  private readonly resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.render(performance.now());
  };

  private readonly animate = (time: number): void => {
    if (this.disposed) return;
    this.render(time);
    this.animationFrame = requestAnimationFrame(this.animate);
  };

  private render(time: number): void {
    if (this.disposed) return;
    const ctx = this.context;
    const width = this.canvas.width;
    const height = this.canvas.height;
    ctx.clearRect(0, 0, width, height);
    if (this.state === "hidden" || width === 0 || height === 0) return;

    if (!this.performer.render(ctx, width, height, time)) {
      this.fallback.render(ctx, width, height, time);
    }
  }
}
