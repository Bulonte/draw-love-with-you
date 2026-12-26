import { isCharacterAction, type ActionIntent, type AiMode, type AnalyzeRequest, type AnalyzeResponse, type CharacterActionId, type Emotion, type HealthResponse, type PhaseId } from "../shared/contracts.js";
import type { AiClient, AnalyzeInput, AnalyzeResult } from "./index.js";

export interface AnalyzeTrace {
  requestId: string;
  phaseId: PhaseId;
  drawingId: string;
  revision: number;
  attempt: number;
  outcome: "started" | "retry" | "success" | "fallback" | "invalid" | "cancelled";
  reason?: string;
}

export class AnalyzeValidationError extends Error {
  public constructor(message: string) { super(message); this.name = "AnalyzeValidationError"; }
}

export function validateAnalyzeResponse(value: unknown, input: AnalyzeInput, requestId: string): AnalyzeResponse {
  if (!isRecord(value)) throw new AnalyzeValidationError("响应不是对象");
  const r = value;
  if (r.request_id !== requestId || r.phase_id !== input.phaseId || r.drawing_id !== input.drawingId || r.revision !== input.revision) throw new AnalyzeValidationError("响应身份与当前请求不匹配");
  if (r.mode !== "live" && r.mode !== "demo") throw new AnalyzeValidationError("响应模式无效");
  if (!Array.isArray(r.drawing_candidates) || r.drawing_candidates.length > 3 || !r.drawing_candidates.every((candidate) => isRecord(candidate) && typeof candidate.label === "string" && candidate.label.length > 0 && candidate.label.length <= 64 && finite(candidate.confidence) && candidate.confidence >= 0 && candidate.confidence <= 1)) throw new AnalyzeValidationError("画作候选无效");
  if (!Array.isArray(r.possible_intents) || r.possible_intents.length > 5 || !r.possible_intents.every((intent) => typeof intent === "string" && intent.length > 0 && intent.length <= 64)) throw new AnalyzeValidationError("意图候选无效");
  if (typeof r.suggested_action !== "string" || !isCharacterAction(r.suggested_action) || (input.allowedActions.length > 0 && !input.allowedActions.includes(r.suggested_action))) throw new AnalyzeValidationError("动作不在允许列表内");
  if (!(r.target_drawing_id === null || r.target_drawing_id === input.drawingId)) throw new AnalyzeValidationError("目标画作无效");
  if (r.target_point !== null && (!isRecord(r.target_point) || !finite(r.target_point.x) || r.target_point.x < 0 || r.target_point.x > 1 || !finite(r.target_point.y) || r.target_point.y < 0 || r.target_point.y > 1)) throw new AnalyzeValidationError("目标位置无效");
  if (!Number.isInteger(r.duration_ms) || (r.duration_ms as number) < 200 || (r.duration_ms as number) > 5000) throw new AnalyzeValidationError("动作时长无效");
  if (!["curious", "happy", "hesitant", "sad", "neutral"].includes(String(r.emotion))) throw new AnalyzeValidationError("情绪无效");
  if (typeof r.memory_link_id !== "string" && r.memory_link_id !== null) throw new AnalyzeValidationError("记忆引用无效");
  if (!["low", "medium", "high"].includes(String(r.uncertainty))) throw new AnalyzeValidationError("不确定度无效");
  if (typeof r.fallback !== "boolean") throw new AnalyzeValidationError("降级标记无效");
  return r as unknown as AnalyzeResponse;
}

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }
function abortError(): DOMException { return new DOMException("分析请求已被更新取代", "AbortError"); }

export class HttpAiClient implements AiClient {
  private nextRequestNumber = 1;
  private readonly activeByDrawing = new Map<string, { token: symbol; controller: AbortController }>();
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;
  private readonly onState: (state: { mode: AiMode; fallback: boolean; message?: string }) => void;
  private readonly onTrace: (trace: AnalyzeTrace) => void;

  public constructor(options: { timeoutMs?: number; fetcher?: typeof fetch; onState?: (state: { mode: AiMode; fallback: boolean; message?: string }) => void; onTrace?: (trace: AnalyzeTrace) => void } = {}) {
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.fetcher = options.fetcher ?? globalThis.fetch.bind(globalThis);
    this.onState = options.onState ?? (() => undefined);
    this.onTrace = options.onTrace ?? (() => undefined);
  }

  public async analyze(input: AnalyzeInput, signal?: AbortSignal): Promise<AnalyzeResult> {
    validateInput(input);
    const previous = this.activeByDrawing.get(input.drawingId);
    previous?.controller.abort();
    const token = Symbol(input.drawingId);
    const controller = new AbortController();
    this.activeByDrawing.set(input.drawingId, { token, controller });
    const abort = (): void => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) controller.abort();
    let lastError: unknown;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        if (controller.signal.aborted || this.activeByDrawing.get(input.drawingId)?.token !== token) {
          this.onTrace({ requestId: `req-${this.nextRequestNumber}`, phaseId: input.phaseId, drawingId: input.drawingId, revision: input.revision, attempt: attempt + 1, outcome: "cancelled", reason: "superseded_or_aborted" });
          throw abortError();
        }
        const requestId = `req-${this.nextRequestNumber++}`;
        const body = this.createRequest(input, requestId);
        const identity = { requestId, phaseId: input.phaseId, drawingId: input.drawingId, revision: input.revision, attempt: attempt + 1 };
        this.onTrace({ ...identity, outcome: "started" });
        const timeout = new AbortController();
        const onAbort = (): void => timeout.abort();
        controller.signal.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(() => timeout.abort(), this.timeoutMs);
        try {
          const response = await this.fetcher("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: timeout.signal });
          if (!response.ok) {
            const retryable = response.status >= 500;
            const statusError = new Error(`HTTP ${response.status}`);
            if (retryable && attempt === 0) {
              this.onTrace({ ...identity, outcome: "retry", reason: `HTTP ${response.status}` });
              continue;
            }
            lastError = statusError;
            this.onTrace({ ...identity, outcome: "invalid", reason: `HTTP ${response.status}` });
            break;
          }
          let raw: unknown;
          try { raw = await response.json() as unknown; } catch {
            lastError = new AnalyzeValidationError("响应 JSON 无效");
            this.onTrace({ ...identity, outcome: "invalid", reason: "response_json_invalid" });
            break;
          }
          let validated: AnalyzeResponse;
          try { validated = validateAnalyzeResponse(raw, input, requestId); } catch {
            lastError = new AnalyzeValidationError("响应契约校验失败");
            this.onTrace({ ...identity, outcome: "invalid", reason: "response_contract_invalid" });
            break;
          }
          if (controller.signal.aborted || this.activeByDrawing.get(input.drawingId)?.token !== token) throw abortError();
          const result = toResult(validated);
          this.onTrace({ ...identity, outcome: "success", ...(validated.fallback ? { reason: "server_fallback" } : {}) });
          this.onState({ mode: validated.mode, fallback: validated.fallback });
          return result;
        } catch (error) {
          if (controller.signal.aborted || this.activeByDrawing.get(input.drawingId)?.token !== token) {
            this.onTrace({ ...identity, outcome: "cancelled", reason: "superseded_or_aborted" });
            throw abortError();
          }
          lastError = error;
          const reason = error instanceof Error ? error.name : "request_error";
          if (attempt === 0) {
            this.onTrace({ ...identity, outcome: "retry", reason });
            continue;
          }
          this.onTrace({ ...identity, outcome: "invalid", reason });
          break;
        } finally {
          clearTimeout(timer);
          controller.signal.removeEventListener("abort", onAbort);
        }
      }
      if (controller.signal.aborted || this.activeByDrawing.get(input.drawingId)?.token !== token) throw abortError();
      const fallbackRequestId = `req-${this.nextRequestNumber++}`;
      this.onTrace({ requestId: fallbackRequestId, phaseId: input.phaseId, drawingId: input.drawingId, revision: input.revision, attempt: 0, outcome: "fallback", reason: describeError(lastError) });
      this.onState({ mode: "demo", fallback: true, message: describeError(lastError) });
      return localFallback(input, fallbackRequestId);
    } finally {
      signal?.removeEventListener("abort", abort);
      if (this.activeByDrawing.get(input.drawingId)?.token === token) this.activeByDrawing.delete(input.drawingId);
    }
  }

  public async getHealth(signal?: AbortSignal): Promise<HealthResponse> {
    const response = await this.fetcher("/api/health", { signal });
    if (!response.ok) throw new Error(`Health HTTP ${response.status}`);
    const value: unknown = await response.json();
    if (!isRecord(value) || (value.mode !== "live" && value.mode !== "demo") || typeof value.ai_available !== "boolean") throw new AnalyzeValidationError("health 响应无效");
    const reactionMode = value.reaction_mode === "legacy" ? "legacy" : value.reaction_mode === "directed" ? "directed" : undefined;
    return { mode: value.mode, ai_available: value.ai_available, ...(reactionMode ? { reaction_mode: reactionMode } : {}) };
  }

  public async setMode(mode: AiMode, signal?: AbortSignal): Promise<AiMode> {
    const response = await this.fetcher("/api/mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }), signal });
    if (!response.ok) throw new Error(`Mode HTTP ${response.status}`);
    const value: unknown = await response.json();
    if (!isRecord(value) || (value.mode !== "live" && value.mode !== "demo")) throw new AnalyzeValidationError("mode 响应无效");
    return value.mode;
  }

  private createRequest(input: AnalyzeInput, requestId: string): AnalyzeRequest {
    return {
      request_id: requestId, session_id: input.sessionId, phase_id: input.phaseId, drawing_id: input.drawingId, revision: input.revision,
      owner: input.owner, image_base64: input.imageBase64, context: { character_state: input.characterState, recent_events: [...input.recentEvents].slice(-20), memories: input.memories.slice(0, 3).map((memory) => ({ ...memory, summary: memory.summary.slice(0, 500) })) },
      allowed_actions: [...input.allowedActions],
    };
  }
}

function validateInput(input: AnalyzeInput): void {
  if (!/^run-[0-9]+$/.test(input.sessionId) || !/^drawing-[0-9]+$/.test(input.drawingId) || !Number.isInteger(input.revision) || input.revision < 1) throw new AnalyzeValidationError("请求身份无效");
  if (input.imageBase64.startsWith("data:") || !input.imageBase64) throw new AnalyzeValidationError("需要纯 Base64 PNG");
}

function toResult(response: AnalyzeResponse): AnalyzeResult {
  const action: ActionIntent = { action: response.suggested_action as CharacterActionId, target_drawing_id: response.target_drawing_id, target_point: response.target_point, duration_ms: response.duration_ms, emotion: response.emotion as Emotion, interruptible: true };
  return { requestId: response.request_id, phaseId: response.phase_id as PhaseId, drawingId: response.drawing_id, revision: response.revision, action, drawingCandidates: response.drawing_candidates, possibleIntents: response.possible_intents, uncertainty: response.uncertainty, fallback: response.fallback };
}

function localFallback(input: AnalyzeInput, requestId: string): AnalyzeResult {
  const preference: CharacterActionId[] = ["LOOK_AT_DRAWING", "HESITATE", "WAIT_FOR_PLAYER"];
  const action = preference.find((candidate) => input.allowedActions.includes(candidate)) ?? input.allowedActions[0] ?? "WAIT_FOR_PLAYER";
  return { requestId, phaseId: input.phaseId, drawingId: input.drawingId, revision: input.revision, action: { action, target_drawing_id: input.drawingId, target_point: { x: 0.5, y: 0.5 }, duration_ms: 1200, emotion: "hesitant", interruptible: true }, drawingCandidates: [], possibleIntents: [], uncertainty: "high", fallback: true };
}
function describeError(error: unknown): string { return error instanceof Error ? error.message : "分析失败"; }

export function parseAnalyzeResponseForTests(value: unknown, input: AnalyzeInput, requestId: string): AnalyzeResponse { return validateAnalyzeResponse(value, input, requestId); }
