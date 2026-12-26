import type { Memory } from "../shared/contracts.js";
import type { CharacterDrawingPlan, CharacterDrawingPlanIdentity } from "../character/CharacterDrawingPlan.js";
import { validateCharacterDrawingPlan } from "../character/CharacterDrawingPlan.js";

export interface DrawingPlanInput extends CharacterDrawingPlanIdentity { memory: Memory; canvasImageBase64: string; strokeSummary: string; }

export class DrawingPlanClient {
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number | null;

  public constructor(options: { fetcher?: typeof fetch; timeoutMs?: number | null } = {}) {
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs === undefined ? 35000 : options.timeoutMs;
  }

  public async create(input: DrawingPlanInput, signal?: AbortSignal): Promise<CharacterDrawingPlan> {
    const identity: CharacterDrawingPlanIdentity = { ...input, request_id: input.request_id };
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = this.timeoutMs === null ? null : setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher("/api/character-drawing-plan", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
        body: JSON.stringify({ ...identity, evidence_event_ids: input.memory.evidence_event_ids, memory_summary: `${input.memory.character_interpretation} ${input.memory.character_action} ${input.memory.player_response} ${input.memory.outcome}`.slice(0, 800), canvas_image_base64: input.canvasImageBase64.slice(0, 2_800_000), stroke_summary: input.strokeSummary.slice(0, 1200) }),
      });
      if (!response.ok) throw new Error(`绘画计划请求失败（HTTP ${response.status}）`);
      const raw: unknown = await response.json();
      const validation = validateCharacterDrawingPlan(raw, identity, input.memory);
      if (!validation.ok) throw new Error(`绘画计划校验失败：${validation.reason}`);
      return validation.plan;
    } finally {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
}

