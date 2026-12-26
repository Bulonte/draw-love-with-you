import type { CharacterStagePerformance } from "./CharacterStagePerformance.js";

export type CharacterVisualState = "hidden" | "idle" | "observing" | "trying" | "interrupted";

const ANIMATION_INTERVAL_MS = 120;

export class CharacterVisual {
  private readonly context: CanvasRenderingContext2D;
  private animationFrame = 0;
  private lastFrameAt = 0;
  private state: CharacterVisualState = "idle";

  public constructor(private readonly canvas: HTMLCanvasElement, private readonly performance: CharacterStagePerformance) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("character canvas 2d context is unavailable");
    this.context = context;
    this.performance.setOnAssetsChanged(() => this.render(window.performance.now()));
    this.resize();
    window.addEventListener("resize", this.resize);
    this.animationFrame = requestAnimationFrame(this.animate);
  }

  public setState(state: CharacterVisualState): void {
    if (this.state === state) return;
    this.state = state;
    this.performance.setCharacterState(state);
    this.render(performance.now());
  }

  public dispose(): void {
    cancelAnimationFrame(this.animationFrame);
    window.removeEventListener("resize", this.resize);
  }

  private readonly resize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.render(performance.now());
  };

  private readonly animate = (time: number): void => {
    if (time - this.lastFrameAt >= ANIMATION_INTERVAL_MS) {
      this.render(time);
      this.lastFrameAt = time;
    }
    this.animationFrame = requestAnimationFrame(this.animate);
  };

  private render(time: number): void {
    const ctx = this.context;
    const width = this.canvas.width;
    const height = this.canvas.height;
    ctx.clearRect(0, 0, width, height);
    if (this.state === "hidden" || width === 0 || height === 0) return;

    this.performance.render(ctx, width, height, time);
  }
}
