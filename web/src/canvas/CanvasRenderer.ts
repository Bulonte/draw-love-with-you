import { CANVAS_CONFIG } from "./CanvasConfig.js";
import { WARM_PAPER_IMAGE } from "../assets/index.js";
import { getDrawingBounds, getSelectionBounds, getSelectionHandles } from "./DrawingGeometry.js";
import type { DrawingObject, Stroke } from "../shared/contracts.js";
const SELECTION_COLOR = "#6f8ca0";
const PAPER_COLOR = "#fffdf6";
const OWNER_COLORS = {
  player: "#2b2b2b",
  character: "#687f91",
};

/** Offscreen paper/player/character/presentation layers composited into one UI-free canvas. */
export class CanvasRenderer {
  private readonly context: CanvasRenderingContext2D;
  private readonly layers = {
    paper: document.createElement("canvas"),
    player: document.createElement("canvas"),
    character: document.createElement("canvas"),
    presentation: document.createElement("canvas"),
  };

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
    for (const layer of Object.values(this.layers)) {
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
    }
  }

  public render(
    strokes: readonly Stroke[],
    drawings: readonly DrawingObject[] = [],
    selectedDrawingId: string | null = null,
  ): void {
    const width = this.canvas.width;
    const height = this.canvas.height;
    const drawingsById = new Map(drawings.map((drawing) => [drawing.drawing_id, drawing]));

    this.drawPaperLayer(width, height);
    this.drawStrokeLayer(this.layers.player, strokes, drawingsById, "player", width, height);
    this.drawStrokeLayer(this.layers.character, strokes, drawingsById, "character", width, height);
    this.drawPresentationLayer(strokes, drawingsById, selectedDrawingId, width, height);

    const ctx = this.context;
    ctx.clearRect(0, 0, width, height);
    for (const layer of [this.layers.paper, this.layers.player, this.layers.character, this.layers.presentation]) {
      ctx.drawImage(layer, 0, 0);
    }
  }

  private drawPaperLayer(width: number, height: number): void {
    const ctx = this.layerContext(this.layers.paper);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = PAPER_COLOR;
    ctx.fillRect(0, 0, width, height);
    WARM_PAPER_IMAGE.draw(ctx, width, height);
  }

  private drawStrokeLayer(
    layer: HTMLCanvasElement,
    strokes: readonly Stroke[],
    drawingsById: Map<string, DrawingObject>,
    owner: Stroke["owner"],
    width: number,
    height: number,
  ): void {
    const ctx = this.layerContext(layer);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = OWNER_COLORS[owner];
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const stroke of strokes) {
      if (stroke.owner !== owner || stroke.visibility !== "visible" || stroke.points.length === 0) continue;
      const transform = drawingsById.get(stroke.group_id)?.transform ?? { x: 0, y: 0, scale: 1, rotation: 0 };
      ctx.lineWidth = Math.max(1, stroke.width * width * transform.scale);
      this.strokeSmoothPath(ctx, stroke, transform, width, height);
    }
  }

  private drawPresentationLayer(
    strokes: readonly Stroke[],
    drawingsById: Map<string, DrawingObject>,
    selectedDrawingId: string | null,
    width: number,
    height: number,
  ): void {
    const ctx = this.layerContext(this.layers.presentation);
    ctx.clearRect(0, 0, width, height);
    if (!selectedDrawingId) return;
    const selected = drawingsById.get(selectedDrawingId);
    if (!selected || selected.visibility !== "visible") return;
    const bounds = getSelectionBounds(selected, strokes);
    if (!bounds) return;
    ctx.strokeStyle = SELECTION_COLOR;
    ctx.lineWidth = Math.max(1, CANVAS_CONFIG.handleHalfSizeNormalized * width * 0.16);
    ctx.setLineDash([6, 5]);
    ctx.strokeRect(bounds.x * width, bounds.y * height, bounds.w * width, bounds.h * height);
    ctx.setLineDash([]);
    const handleRadius = Math.max(3, CANVAS_CONFIG.handleHalfSizeNormalized * width * 0.65);
    for (const handle of getSelectionHandles(selected, strokes)) {
      ctx.beginPath();
      ctx.arc(handle.point.x * width, handle.point.y * height, handleRadius, 0, Math.PI * 2);
      ctx.fillStyle = "#fffdf6";
      ctx.fill();
      ctx.stroke();
    }
    const actual = getDrawingBounds(selected, strokes);
    if (actual.w > 0 || actual.h > 0) {
      ctx.fillStyle = SELECTION_COLOR;
      ctx.font = `${Math.max(10, Math.round(width * 0.012))}px system-ui, sans-serif`;
      ctx.fillText(
        `${selected.drawing_id} · r${selected.revision}`,
        actual.x * width,
        Math.max(12, actual.y * height - 6),
      );
    }
  }

  private strokeSmoothPath(
    ctx: CanvasRenderingContext2D,
    stroke: Stroke,
    transform: DrawingObject["transform"],
    width: number,
    height: number,
  ): void {
    const points = stroke.points.map((point) => ({
      x: (transform.x + (point.x - 0.5) * transform.scale + 0.5) * width,
      y: (transform.y + (point.y - 0.5) * transform.scale + 0.5) * height,
    }));
    if (points.length === 1) {
      ctx.beginPath();
      ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
      return;
    }
    const freehandStyle = stroke.owner === "character" && stroke.points.length >= 6;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    if (freehandStyle) {
      // Character plans already contain authored corners and direction changes; preserve them.
      for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index]!.x, points[index]!.y);
    } else {
      for (let index = 1; index < points.length - 1; index += 1) {
        const midX = (points[index]!.x + points[index + 1]!.x) / 2;
        const midY = (points[index]!.y + points[index + 1]!.y) / 2;
        ctx.quadraticCurveTo(points[index]!.x, points[index]!.y, midX, midY);
      }
      const last = points[points.length - 1]!;
      ctx.lineTo(last.x, last.y);
    }
    ctx.stroke();
  }

  private layerContext(layer: HTMLCanvasElement): CanvasRenderingContext2D {
    const ctx = layer.getContext("2d");
    if (!ctx) throw new Error("offscreen canvas 2d context is unavailable");
    return ctx;
  }
}
