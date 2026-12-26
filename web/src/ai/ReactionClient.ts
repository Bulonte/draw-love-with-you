import type { Emotion, PhaseId } from "../shared/contracts.js";
import type { ReactionDecision } from "../game/ReactionPolicy.js";
import { getMotifDef } from "../character/motifs/index.js";
import { MOTIF_DEFS } from "../character/motifs/index.js";

export interface ReactionClientInput {
  requestId: string;
  sessionId: string;
  phaseId: PhaseId;
  drawingId: string;
  revision: number;
  canvasRevision: number;
  memoryId: string;
  evidenceEventIds: readonly string[];
  memorySummary: string;
  drawingSummary: string;
  allowedDecisions: readonly string[];
  allowedMotifs: readonly string[];
  allowedRelations: readonly string[];
  allowedRecipes: readonly string[];
  allowedEmotions: readonly string[];
  allowedMotifRelations: Record<string, string[]>;
  preferredMotif: string;
  canvasImageBase64?: string;
}

export interface ReactionClientOptions {
  fetcher?: typeof fetch;
  timeoutMs?: number | null;
}

const DEFAULT_TIMEOUT_MS = 3500;
const ALLOWED_DECISIONS = new Set(["add_detail", "relay", "echo", "offer", "hesitate", "refuse"]);
const ALLOWED_EMOTIONS = new Set<Emotion>(["curious", "happy", "hesitant", "sad", "neutral"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a raw response object against the request whitelists and the motif relation table.
 * Mirrors validateReactionResponse in server/reaction.go.
 */
export function validateReactionDecision(raw: unknown, input: ReactionClientInput): ReactionDecision | null {
  if (!isRecord(raw)) return null;
  if (raw.v !== 1) return null;
  if (raw.request_id !== input.requestId || raw.session_id !== input.sessionId || raw.phase_id !== input.phaseId || raw.drawing_id !== input.drawingId || raw.revision !== input.revision) return null;
  const decision = raw.decision;
  const motif = raw.motif;
  const relation = raw.relation;
  const emotion = raw.emotion;
  const recipe = raw.recipe;
  if (typeof decision !== "string" || !ALLOWED_DECISIONS.has(decision) || !input.allowedDecisions.includes(decision)) return null;
  if (typeof motif !== "string" || !input.allowedMotifs.includes(motif)) return null;
  if (typeof relation !== "string" || !input.allowedRelations.includes(relation)) return null;
  const def = getMotifDef(motif);
  if (!def || !def.relations.includes(relation as never)) return null;
  const motifRelations = input.allowedMotifRelations[motif] ?? def.relations;
  if (!motifRelations.includes(relation)) return null;
  if (typeof emotion !== "string" || !ALLOWED_EMOTIONS.has(emotion as Emotion) || !input.allowedEmotions.includes(emotion)) return null;
  if (typeof recipe !== "string" || !input.allowedRecipes.includes(recipe)) return null;
  if (typeof raw.pause_ms !== "number" || !Number.isInteger(raw.pause_ms) || raw.pause_ms < 0 || raw.pause_ms > 1200) return null;
  const evidence = raw.evidence_event_ids;
  if (!Array.isArray(evidence) || evidence.length === 0 || evidence.length > input.evidenceEventIds.length) return null;
  for (const id of evidence) {
    if (typeof id !== "string" || !input.evidenceEventIds.includes(id)) return null;
  }
  return {
    v: 1,
    request_id: input.requestId,
    session_id: input.sessionId,
    phase_id: input.phaseId,
    drawing_id: input.drawingId,
    revision: input.revision,
    decision: decision as ReactionDecision["decision"],
    motif,
    relation: relation as ReactionDecision["relation"],
    emotion: emotion as Emotion,
    pause_ms: raw.pause_ms,
    recipe: recipe as ReactionDecision["recipe"],
    evidence_event_ids: [...(evidence as string[])],
    mode: raw.mode === "live" ? "live" : "demo",
    fallback: raw.fallback === true,
    source: raw.fallback === true ? "fallback" : "live",
  };
}

export class ReactionClient {
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number | null;

  public constructor(options: ReactionClientOptions = {}) {
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs;
  }

  /** Requests a reaction decision. Returns null on network error, timeout or validation failure. */
  public async create(input: ReactionClientInput, signal?: AbortSignal): Promise<ReactionDecision | null> {
    const controller = new AbortController();
    const abort = (): void => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = this.timeoutMs === null ? null : setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetcher("/api/character-reaction", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          request_id: input.requestId,
          session_id: input.sessionId,
          phase_id: input.phaseId,
          drawing_id: input.drawingId,
          revision: input.revision,
          canvas_revision: input.canvasRevision,
          memory_id: input.memoryId,
          evidence_event_ids: [...input.evidenceEventIds],
          memory_summary: input.memorySummary.slice(0, 800),
          drawing_summary: input.drawingSummary.slice(0, 600),
          allowed_decisions: [...input.allowedDecisions],
          allowed_motifs: [...input.allowedMotifs],
          allowed_relations: [...input.allowedRelations],
          allowed_recipes: [...input.allowedRecipes],
          allowed_emotions: [...input.allowedEmotions],
          allowed_motif_relations: input.allowedMotifRelations,
          preferred_motif: input.preferredMotif,
          ...(input.canvasImageBase64 ? { canvas_image_base64: input.canvasImageBase64.slice(0, 400 * 1024) } : {}),
        }),
      });
      if (!response.ok) return null;
      const raw: unknown = await response.json();
      return validateReactionDecision(raw, input);
    } catch {
      return null;
    } finally {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }
}

/** Builds the allowed_motif_relations table from MOTIF_DEFS so the frontend stays the single source. */
export function allowedMotifRelationsTable(): Record<string, string[]> {
  const table: Record<string, string[]> = {};
  for (const def of MOTIF_DEFS) table[def.id] = [...def.relations];
  return table;
}
