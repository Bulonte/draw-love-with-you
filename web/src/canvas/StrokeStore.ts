import type { Owner, Stroke, StrokePoint } from "../shared/contracts.js";

export interface StrokeStart {
  owner: Owner;
  point: StrokePoint;
  createdAtMs: number;
}

export class StrokeStore {
  private readonly strokes: Stroke[] = [];
  private activeStroke: Stroke | null = null;
  private nextStrokeNumber = 1;
  private drawingRevision = 0;

  public begin(input: StrokeStart): Stroke {
    if (this.activeStroke) this.finish();
    this.drawingRevision += 1;
    for (const drawingStroke of this.strokes) {
      if (drawingStroke.group_id === "drawing-1") {
        drawingStroke.revision = this.drawingRevision;
      }
    }
    const stroke: Stroke = {
      v: 1,
      stroke_id: `s-${this.nextStrokeNumber}`,
      session_id: "run-001",
      owner: input.owner,
      layer_id: input.owner === "player" ? "player-main" : "character-main",
      created_at_ms: input.createdAtMs,
      color: input.owner === "player" ? "graphite-dark" : "blue-gray",
      width: 0.004,
      points: [input.point],
      group_id: "drawing-1",
      visibility: "visible",
      revision: this.drawingRevision,
    };
    this.nextStrokeNumber += 1;
    this.strokes.push(stroke);
    this.activeStroke = stroke;
    return stroke;
  }

  public append(point: StrokePoint): Stroke | null {
    if (!this.activeStroke) return null;
    this.activeStroke.points.push(point);
    return this.activeStroke;
  }

  public finish(): Stroke | null {
    const finished = this.activeStroke;
    this.activeStroke = null;
    return finished;
  }

  public undo(owner: Owner): Stroke | null {
    this.finish();
    const stroke = [...this.strokes].reverse().find(
      (candidate) => candidate.owner === owner && candidate.visibility === "visible",
    );
    if (!stroke) return null;
    this.drawingRevision += 1;
    stroke.visibility = "hidden";
    for (const drawingStroke of this.strokes) {
      if (drawingStroke.group_id === stroke.group_id) {
        drawingStroke.revision = this.drawingRevision;
      }
    }
    return stroke;
  }

  public getVisibleStrokes(): readonly Stroke[] {
    return this.strokes.filter((stroke) => stroke.visibility === "visible");
  }

  public getRevision(): number {
    return this.drawingRevision;
  }

  public getActiveStroke(): Stroke | null {
    return this.activeStroke;
  }
}
