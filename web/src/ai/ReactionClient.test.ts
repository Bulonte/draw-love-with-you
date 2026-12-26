import { describe, expect, it } from "vitest";
import { ReactionClient, allowedMotifRelationsTable, validateReactionDecision, type ReactionClientInput } from "./ReactionClient.js";

const validInput: ReactionClientInput = {
  requestId: "req-1",
  sessionId: "sess-1",
  phaseId: "IDENTITY",
  drawingId: "drawing-1",
  revision: 2,
  canvasRevision: 5,
  memoryId: "memory-1",
  evidenceEventIds: ["evt-1", "evt-2"],
  memorySummary: "player drew a circle",
  drawingSummary: "a circle",
  allowedDecisions: ["add_detail", "relay", "echo", "offer", "hesitate", "refuse"],
  allowedMotifs: ["heart", "sun", "flower"],
  allowedRelations: ["above", "on", "inside"],
  allowedRecipes: ["reaction.add_detail", "relay", "echo", "offer", "hesitate", "refuse"],
  allowedEmotions: ["curious", "happy", "hesitant", "sad", "neutral"],
  allowedMotifRelations: { heart: ["above", "right", "left", "below"], sun: ["above", "right", "left"], flower: ["below", "left", "right", "on"] },
  preferredMotif: "heart",
};

function validRaw(): Record<string, unknown> {
  return {
    v: 1,
    request_id: "req-1",
    session_id: "sess-1",
    phase_id: "IDENTITY",
    drawing_id: "drawing-1",
    revision: 2,
    decision: "add_detail",
    motif: "heart",
    relation: "above",
    emotion: "happy",
    pause_ms: 400,
    recipe: "reaction.add_detail",
    evidence_event_ids: ["evt-1"],
    mode: "demo",
    fallback: true,
  };
}

describe("validateReactionDecision", () => {
  it("accepts a valid decision and marks source", () => {
    const result = validateReactionDecision(validRaw(), validInput);
    expect(result).not.toBeNull();
    expect(result?.decision).toBe("add_detail");
    expect(result?.source).toBe("fallback");
    expect(result?.evidence_event_ids).toEqual(["evt-1"]);
  });

  it("rejects mismatched request identity", () => {
    const raw = { ...validRaw(), request_id: "other" };
    expect(validateReactionDecision(raw, validInput)).toBeNull();
  });

  it("rejects a decision outside the whitelist", () => {
    const raw = { ...validRaw(), decision: "dance" };
    expect(validateReactionDecision(raw, validInput)).toBeNull();
  });

  it("rejects a relation not allowed for the motif", () => {
    const raw = { ...validRaw(), relation: "inside" };
    expect(validateReactionDecision(raw, validInput)).toBeNull();
  });

  it("rejects pause_ms out of range and non-integer values", () => {
    expect(validateReactionDecision({ ...validRaw(), pause_ms: 5000 }, validInput)).toBeNull();
    expect(validateReactionDecision({ ...validRaw(), pause_ms: 1.5 }, validInput)).toBeNull();
  });

  it("rejects evidence ids not present in the request", () => {
    const raw = { ...validRaw(), evidence_event_ids: ["evt-unknown"] };
    expect(validateReactionDecision(raw, validInput)).toBeNull();
  });

  it("rejects empty evidence list", () => {
    const raw = { ...validRaw(), evidence_event_ids: [] };
    expect(validateReactionDecision(raw, validInput)).toBeNull();
  });

  it("rejects unknown motif or emotion", () => {
    expect(validateReactionDecision({ ...validRaw(), motif: "dragon" }, validInput)).toBeNull();
    expect(validateReactionDecision({ ...validRaw(), emotion: "angry" }, validInput)).toBeNull();
  });
});

describe("ReactionClient", () => {
  it("returns null on non-ok response", async () => {
    const client = new ReactionClient({
      fetcher: (async () => new Response("nope", { status: 500 })) as typeof fetch,
      timeoutMs: null,
    });
    const result = await client.create(validInput);
    expect(result).toBeNull();
  });

  it("returns null when the response body fails validation", async () => {
    const client = new ReactionClient({
      fetcher: (async () => new Response(JSON.stringify({ ...validRaw(), decision: "dance" }), { status: 200 })) as typeof fetch,
      timeoutMs: null,
    });
    const result = await client.create(validInput);
    expect(result).toBeNull();
  });

  it("returns the parsed decision on a valid response and sends the expected body", async () => {
    const sent: { body?: Record<string, unknown> } = {};
    const client = new ReactionClient({
      fetcher: (async (_url: string, init?: RequestInit) => {
        sent.body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return new Response(JSON.stringify(validRaw()), { status: 200 });
      }) as typeof fetch,
      timeoutMs: null,
    });
    const result = await client.create(validInput);
    expect(result?.motif).toBe("heart");
    expect(sent.body?.request_id).toBe("req-1");
    expect(sent.body?.allowed_motifs).toEqual(["heart", "sun", "flower"]);
  });

  it("aborts on timeout and returns null", async () => {
    const client = new ReactionClient({
      fetcher: ((_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })) as typeof fetch,
      timeoutMs: 10,
    });
    const result = await client.create(validInput);
    expect(result).toBeNull();
  });
});

describe("allowedMotifRelationsTable", () => {
  it("exposes every motif with its allowed relations", () => {
    const table = allowedMotifRelationsTable();
    expect(table.heart).toContain("above");
    expect(table.heart.length).toBeGreaterThan(0);
  });
});
