import { describe, expect, it, vi } from "vitest";
import { HttpAiClient, validateAnalyzeResponse } from "./AiClient.js";
import type { AnalyzeInput } from "./index.js";
import validFixture from "../../../tests/fixtures/ai-demo-response.json";
import invalidFixture from "../../../tests/fixtures/ai-invalid-action-response.json";

const input: AnalyzeInput = { sessionId: "run-1", phaseId: "CO_CREATION", drawingId: "drawing-1", revision: 1, owner: "player", imageBase64: "iVBORw0KGgo=", characterState: "curious", recentEvents: [], memories: [], allowedActions: ["LOOK_AT_DRAWING", "HESITATE", "WAIT_FOR_PLAYER"] };
function response(requestId: string, revision: number) { return { ...validFixture, request_id: requestId, phase_id: input.phaseId, drawing_id: input.drawingId, revision, suggested_action: "LOOK_AT_DRAWING", target_drawing_id: input.drawingId }; }
const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("AI client contract and stale protection", () => {
  it("loads fixtures and rejects invalid action and identity", () => {
    const fixture = { ...validFixture, phase_id: input.phaseId, drawing_id: input.drawingId, suggested_action: "LOOK_AT_DRAWING", target_drawing_id: input.drawingId };
    expect(validateAnalyzeResponse(fixture, input, "req-1").suggested_action).toBe("LOOK_AT_DRAWING");
    const invalid = { ...invalidFixture, phase_id: input.phaseId, drawing_id: input.drawingId, target_drawing_id: input.drawingId };
    expect(() => validateAnalyzeResponse(invalid, input, "req-1")).toThrow();
    expect(() => validateAnalyzeResponse(response("req-2", 1), input, "req-1")).toThrow();
  });

  it("retries with a new ID and consumes HTTP fallback without retry", async () => {
    const bodies: Array<{ request_id: string }> = [];
    const traces: Array<{ outcome: string; attempt: number }> = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => { const body = JSON.parse(String(init?.body)) as { request_id: string }; bodies.push(body); return bodies.length === 1 ? new Response("offline", { status: 503 }) : json(response(body.request_id, 1)); }) as typeof fetch;
    const result = await new HttpAiClient({ fetcher, onTrace: (trace) => traces.push({ outcome: trace.outcome, attempt: trace.attempt }) }).analyze(input);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.request_id).not.toBe(bodies[1]?.request_id);
    expect(traces).toEqual([{ outcome: "started", attempt: 1 }, { outcome: "retry", attempt: 1 }, { outcome: "started", attempt: 2 }, { outcome: "success", attempt: 2 }]);
    expect(result.action?.interruptible).toBe(true);
    const fallbackFetch = vi.fn(async () => json({ ...response("req-1", 1), fallback: true })) as typeof fetch;
    await new HttpAiClient({ fetcher: fallbackFetch }).analyze(input);
    expect(fallbackFetch).toHaveBeenCalledTimes(1);
  });

  it("discards superseded response and preserves newer revision", async () => {
    let releaseFirst!: (value: Response) => void;
    const order: string[] = [];
    const traces: string[] = [];
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => { const body = JSON.parse(String(init?.body)) as { request_id: string; revision: number }; order.push(`${body.request_id}:${body.revision}`); return body.revision === 1 ? new Promise<Response>((resolve) => { releaseFirst = resolve; }) : Promise.resolve(json(response(body.request_id, body.revision))); }) as typeof fetch;
    const client = new HttpAiClient({ fetcher, onTrace: (trace) => traces.push(trace.outcome) });
    const first = client.analyze(input).catch((error: unknown) => error);
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf("function"));
    const second = await client.analyze({ ...input, revision: 2 });
    releaseFirst(json(response("req-1", 1)));
    const old = await first;
    expect(order).toEqual(["req-1:1", "req-2:2"]);
    expect(old).toMatchObject({ name: "AbortError" });
    expect(second.revision).toBe(2);
    expect(traces).toContain("cancelled");
  });

  it("returns an allowed local fallback after network failures", async () => {
    const fetcher = vi.fn(async () => { throw new TypeError("offline"); }) as typeof fetch;
    const result = await new HttpAiClient({ fetcher, timeoutMs: 20 }).analyze(input);
    expect(result.fallback).toBe(true);
    expect(["LOOK_AT_DRAWING", "HESITATE", "WAIT_FOR_PLAYER"]).toContain(result.action?.action);
  });
});
