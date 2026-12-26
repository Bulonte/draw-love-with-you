import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const dir = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(dir, "手绘素材预览");
fs.mkdirSync(outDir, { recursive: true });

const webDir = path.resolve(dir, "../../draw-love-with-you/web");
const tmpEntry = path.join(outDir, "_motifs.bundle.mjs");
const tmpCjs = path.join(outDir, "_motifs.bundle.cjs");
const srcEntry = path.join(webDir, "src/character/motifs/index.ts");

const esbuildCli = path.join(webDir, "node_modules/esbuild/bin/esbuild");

execFileSync(process.execPath, [
  esbuildCli,
  srcEntry,
  "--bundle",
  "--format=cjs",
  "--platform=node",
  "--outfile=" + tmpCjs,
], { stdio: "inherit" });

const { createRequire } = await import("node:module");
const require = createRequire(import.meta.url);
const motifs = require(tmpCjs);

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const payload = Buffer.concat([name, data]);
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  payload.copy(out, 4);
  out.writeUInt32BE(crc32(payload), data.length + 8);
  return out;
}
function png(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[row + 1 + x * 4] = rgba[i];
      raw[row + 2 + x * 4] = rgba[i + 1];
      raw[row + 3 + x * 4] = rgba[i + 2];
      raw[row + 4 + x * 4] = rgba[i + 3];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const STYLE_COLORS = {
  "blue-gray": [104, 127, 145],
  "graphite-soft": [84, 88, 93],
};

function setPixel(pixels, width, height, x, y, color, alpha) {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
  const i = (y * width + x) * 4;
  const a = Math.min(1, alpha);
  pixels[i] = Math.round(pixels[i] * (1 - a) + color[0] * a);
  pixels[i + 1] = Math.round(pixels[i + 1] * (1 - a) + color[1] * a);
  pixels[i + 2] = Math.round(pixels[i + 2] * (1 - a) + color[2] * a);
  pixels[i + 3] = 255;
}

function drawSegment(pixels, width, height, x0, y0, x1, y1, color, thickness) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const length = Math.max(1, Math.hypot(dx, dy));
  const radius = Math.max(0.8, thickness / 2);
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - radius));
  const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + radius));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - radius));
  const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + radius));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (length * length)));
      const d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
      if (d > radius + 0.6) continue;
      const alpha = Math.max(0, Math.min(1, radius - d + 0.5));
      setPixel(pixels, width, height, x, y, color, alpha);
    }
  }
}

function drawPolyline(pixels, width, height, points, ox, oy, scale, color, thickness) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    drawSegment(
      pixels,
      width,
      height,
      ox + a.x * scale,
      oy + a.y * scale,
      ox + b.x * scale,
      oy + b.y * scale,
      color,
      thickness,
    );
  }
}

function makeCanvas(width, height) {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 255;
    pixels[i + 1] = 252;
    pixels[i + 2] = 244;
    pixels[i + 3] = 255;
  }
  return pixels;
}

function drawGrid(pixels, width, height, cols, rows, cell) {
  const guide = [238, 231, 216];
  for (let c = 0; c <= cols; c++) {
    const x = c * cell;
    for (let y = 0; y < height; y++) setPixel(pixels, width, height, x, y, guide, 0.5);
  }
  for (let r = 0; r <= rows; r++) {
    const y = r * cell;
    for (let x = 0; x < width; x++) setPixel(pixels, width, height, x, y, guide, 0.5);
  }
}

const defs = motifs.MOTIF_DEFS;
const cell = 360;
const cols = 6;
const rows = Math.ceil(defs.length / cols);
const sheetW = cols * cell;
const sheetH = rows * cell;
const sheet = makeCanvas(sheetW, sheetH);
drawGrid(sheet, sheetW, sheetH, cols, rows, cell);

for (let index = 0; index < defs.length; index++) {
  const def = defs[index];
  const col = index % cols;
  const row = Math.floor(index / cols);
  const ox = col * cell + cell * 0.12;
  const oy = row * cell + cell * 0.10;
  const scale = cell * 0.76;
  const strokes = motifs.resolveMotifStrokes(def, 0);
  for (const stroke of strokes) {
    const color = STYLE_COLORS[stroke.style] ?? STYLE_COLORS["blue-gray"];
    const thickness = Math.max(2.2, stroke.width * scale * 2.2);
    drawPolyline(sheet, sheetW, sheetH, stroke.points, ox, oy, scale, color, thickness);
  }
}

fs.writeFileSync(path.join(outDir, "motifs-overview.png"), png(sheetW, sheetH, sheet));

for (const def of defs) {
  const size = 480;
  const pixels = makeCanvas(size, size);
  drawGrid(pixels, size, size, 1, 1, size);
  const pad = 46;
  const scale = size - pad * 2;
  const strokes = motifs.resolveMotifStrokes(def, 0);
  for (const stroke of strokes) {
    const color = STYLE_COLORS[stroke.style] ?? STYLE_COLORS["blue-gray"];
    const thickness = Math.max(3.5, stroke.width * scale * 3);
    drawPolyline(pixels, size, size, stroke.points, pad, pad, scale, color, thickness);
  }
  fs.writeFileSync(path.join(outDir, `${def.id}.png`), png(size, size, pixels));
}

for (const tmp of [tmpCjs, tmpEntry]) {
  if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
}

console.log(`Rendered ${defs.length} motifs -> ${outDir}`);
console.log("overview: motifs-overview.png");
