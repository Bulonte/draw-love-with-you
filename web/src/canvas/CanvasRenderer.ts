import type { DrawingObject, Owner, Stroke } from "../shared/contracts.js";

const PAPER_COLOR = "#fffdf6";
const OWNER_COLORS: Record<Owner, string> = {
  player: "#2b2b2b",
  character: "#687f91",
};

export class CanvasRenderer {
  private readonly context: CanvasRenderingContext2D;

  public constructor(private readonly canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas 2d context is unavailable");
    this.context = context;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  public render(strokes: readonly Stroke[], drawings: readonly DrawingObject[] = []): void {
    const ctx = this.context;
    const drawingsById = new Map(drawings.map((drawing) => [drawing.drawing_id, drawing]));
    const width = this.canvas.width;
    const height = this.canvas.height;
    ctx.fillStyle = PAPER_COLOR;
    ctx.fillRect(0, 0, width, height);
    for (const owner of ["player", "character"] as const) {
      ctx.strokeStyle = OWNER_COLORS[owner];
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (const stroke of strokes) {
        if (stroke.owner !== owner || stroke.visibility !== "visible" || stroke.points.length === 0) continue;
        ctx.lineWidth = Math.max(1, stroke.width * width);
        ctx.beginPath();
        stroke.points.forEach((point, index) => {
          const drawing = drawingsById.get(stroke.group_id);
          const transform = drawing?.transform ?? { x: 0, y: 0, scale: 1 };
          const x = (transform.x + (point.x - 0.5) * transform.scale + 0.5) * width;
          const y = (transform.y + (point.y - 0.5) * transform.scale + 0.5) * height;
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        if (stroke.points.length === 1) {
          ctx.lineTo(stroke.points[0].x * width + 0.1, stroke.points[0].y * height + 0.1);
        }
        ctx.stroke();
      }
    }
  }
}
