import type { Stroke } from "./shared/contracts.js";

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const el = document.getElementById(id);
  if (!(el instanceof ctor)) {
    throw new Error(`#${id} element is missing`);
  }
  return el;
}

const canvas: HTMLCanvasElement = requireElement("paper", HTMLCanvasElement);
const status: HTMLElement = requireElement("status", HTMLElement);

const maybeCtx = canvas.getContext("2d");
if (!maybeCtx) {
  throw new Error("canvas 2d context is unavailable");
}
const ctx: CanvasRenderingContext2D = maybeCtx;

const strokes: Stroke[] = [];
let activeStroke: Stroke | null = null;
let lastTimestamp = 0;

function resizeCanvas(): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  redraw();
}

function toNormalized(event: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
  };
}

function redraw(): void {
  const width = canvas.width;
  const height = canvas.height;
  ctx.fillStyle = "#fffdf6";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#2b2b2b";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    ctx.lineWidth = Math.max(1, stroke.width * width);
    ctx.beginPath();
    stroke.points.forEach((point, index) => {
      const px = point.x * width;
      const py = point.y * height;
      if (index === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  }
}

canvas.addEventListener("pointerdown", (event: PointerEvent) => {
  canvas.setPointerCapture(event.pointerId);
  lastTimestamp = performance.now();
  activeStroke = {
    v: 1,
    stroke_id: `s-${strokes.length + 1}`,
    session_id: "run-001",
    owner: "player",
    layer_id: "player-main",
    created_at_ms: Math.round(lastTimestamp),
    color: "graphite-dark",
    width: 0.004,
    points: [{ ...toNormalized(event), t: 0 }],
    group_id: "drawing-1",
    visibility: "visible",
    revision: 1,
  };
  strokes.push(activeStroke);
  redraw();
});

canvas.addEventListener("pointermove", (event: PointerEvent) => {
  if (!activeStroke) return;
  activeStroke.points.push({
    ...toNormalized(event),
    t: Math.round(performance.now() - lastTimestamp),
  });
  redraw();
});

function finishStroke(): void {
  if (!activeStroke) return;
  status.textContent = `已记录 ${activeStroke.points.length} 个采样点，当前共 ${strokes.length} 笔。`;
  activeStroke = null;
}

canvas.addEventListener("pointerup", finishStroke);
canvas.addEventListener("pointercancel", finishStroke);
window.addEventListener("resize", resizeCanvas);
resizeCanvas();
