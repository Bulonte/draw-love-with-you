import type { Rect } from "./anchor.js";

const GRID_SIZE = 16;

/** 16x16 occupancy grid used to estimate whether a motif placement would cover existing ink. */
export class OccupancyGrid {
  private readonly cells: Uint8Array = new Uint8Array(GRID_SIZE * GRID_SIZE);

  public add(rect: Rect): void {
    for (const [cx, cy] of this.cellsOf(rect)) this.cells[cy * GRID_SIZE + cx] = 1;
  }

  public addPoints(points: readonly { x: number; y: number }[], radius = 0.02): void {
    for (const point of points) this.add({ x: point.x - radius, y: point.y - radius, w: radius * 2, h: radius * 2 });
  }

  public overlapRatio(rect: Rect): number {
    const cells = this.cellsOf(rect);
    if (cells.length === 0) return 0;
    let occupied = 0;
    for (const [cx, cy] of cells) {
      if (this.cells[cy * GRID_SIZE + cx]) occupied += 1;
    }
    return occupied / cells.length;
  }

  private cellsOf(rect: Rect): Array<[number, number]> {
    const x0 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(rect.x * GRID_SIZE)));
    const y0 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor(rect.y * GRID_SIZE)));
    const x1 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor((rect.x + rect.w) * GRID_SIZE - 1e-6)));
    const y1 = Math.max(0, Math.min(GRID_SIZE - 1, Math.floor((rect.y + rect.h) * GRID_SIZE - 1e-6)));
    const result: Array<[number, number]> = [];
    for (let cy = y0; cy <= y1; cy += 1) {
      for (let cx = x0; cx <= x1; cx += 1) result.push([cx, cy]);
    }
    return result;
  }
}
