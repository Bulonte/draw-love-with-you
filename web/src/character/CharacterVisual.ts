export type CharacterVisualState = "hidden" | "idle" | "observing" | "trying" | "interrupted";

const STROKE_COLOR = "#687f91";
const LINE_WIDTH = 3;
const ANIMATION_INTERVAL_MS = 120;

export class CharacterVisual {
  private readonly context: CanvasRenderingContext2D;
  private animationFrame = 0;
  private lastFrameAt = 0;
  private state: CharacterVisualState = "hidden";
  private startedAt = performance.now();

  public constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("character canvas 2d context is unavailable");
    this.context = context;
    this.resize();
    window.addEventListener("resize", this.resize);
    this.animationFrame = requestAnimationFrame(this.animate);
  }

  public setState(state: CharacterVisualState): void {
    if (this.state === state) return;
    this.state = state;
    this.startedAt = performance.now();
    this.render(this.startedAt);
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

    const unit = Math.min(width, height);
    const size = Math.min(unit * 0.17, 150);
    const centerX = width - size * 0.82;
    const centerY = height * 0.69;
    const elapsed = (time - this.startedAt) / 1000;
    const bob = this.state === "idle" ? Math.sin(time / 640) * size * 0.018 : 0;
    const tilt = this.state === "observing" ? -0.1 + Math.sin(elapsed * 2.2) * 0.025 : 0;

    ctx.save();
    ctx.translate(centerX, centerY + bob);
    ctx.rotate(tilt);
    ctx.lineWidth = LINE_WIDTH * (window.devicePixelRatio || 1);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = STROKE_COLOR;
    this.drawBody(ctx, size);
    this.drawFace(ctx, size, time);
    this.drawAction(ctx, size, elapsed);
    ctx.restore();
  }

  private drawBody(ctx: CanvasRenderingContext2D, size: number): void {
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 0.32, size * 0.37, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -size * 0.16, size * 0.3, Math.PI * 1.08, Math.PI * 1.92);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-size * 0.18, size * 0.27);
    ctx.quadraticCurveTo(-size * 0.24, size * 0.42, -size * 0.33, size * 0.43);
    ctx.moveTo(size * 0.18, size * 0.27);
    ctx.quadraticCurveTo(size * 0.24, size * 0.42, size * 0.33, size * 0.43);
    ctx.stroke();
  }

  private drawFace(ctx: CanvasRenderingContext2D, size: number, time: number): void {
    const blink = this.state === "idle" && Math.sin(time / 1700) > 0.985;
    ctx.fillStyle = STROKE_COLOR;
    for (const eyeX of [-1, 1]) {
      ctx.beginPath();
      if (blink) {
        ctx.ellipse(eyeX * size * 0.11, -size * 0.035, size * 0.035, size * 0.009, 0, 0, Math.PI * 2);
      } else {
        ctx.arc(eyeX * size * 0.11, -size * 0.035, size * 0.025, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    ctx.beginPath();
    ctx.arc(0, size * 0.055, size * 0.055, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  private drawAction(ctx: CanvasRenderingContext2D, size: number, elapsed: number): void {
    if (this.state === "observing") {
      const eyeShift = Math.sin(elapsed * 2.5) * size * 0.035;
      ctx.fillStyle = STROKE_COLOR;
      ctx.beginPath();
      ctx.arc(eyeShift, -size * 0.035, size * 0.015, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.state === "trying") {
      const reach = Math.min(1, elapsed * 1.5);
      ctx.beginPath();
      ctx.moveTo(size * 0.22, size * 0.12);
      ctx.quadraticCurveTo(size * (0.4 + reach * 0.25), size * 0.2, size * (0.53 + reach * 0.25), size * 0.08);
      ctx.stroke();
    }

    if (this.state === "interrupted") {
      ctx.beginPath();
      ctx.moveTo(size * 0.3, -size * 0.42);
      ctx.lineTo(size * 0.3, -size * 0.55);
      ctx.moveTo(size * 0.42, -size * 0.37);
      ctx.lineTo(size * 0.5, -size * 0.46);
      ctx.stroke();
    }
  }
}
