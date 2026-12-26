import type { ActionIntent, AiMode, AnalyzeMemoryContext, CharacterActionId, HealthResponse, Owner, PhaseId } from "../shared/contracts.js";

export interface AnalyzeInput {
  sessionId: string;
  phaseId: PhaseId;
  drawingId: string;
  revision: number;
  owner: Owner;
  imageBase64: string;
  characterState: string;
  recentEvents: readonly string[];
  memories: readonly AnalyzeMemoryContext[];
  allowedActions: readonly CharacterActionId[];
}

export interface AnalyzeResult {
  requestId: string;
  phaseId: PhaseId;
  drawingId: string;
  revision: number;
  action: ActionIntent | null;
  drawingCandidates: readonly { label: string; confidence: number }[];
  possibleIntents: readonly string[];
  uncertainty: "low" | "medium" | "high";
  fallback: boolean;
}

export interface AiClient {
  analyze(input: AnalyzeInput, signal?: AbortSignal): Promise<AnalyzeResult>;
  getHealth(signal?: AbortSignal): Promise<HealthResponse>;
  setMode(mode: AiMode, signal?: AbortSignal): Promise<AiMode>;
}

export interface AiModeState { mode: AiMode; fallback: boolean; }
export { HttpAiClient, AnalyzeValidationError, validateAnalyzeResponse } from "./AiClient.js";
