/** Shared frozen contracts v1. See docs/前后端契约.md — do not redefine locally. */

export type Owner = "player" | "character";
export type Actor = Owner | "system";
export type Visibility = "visible" | "hidden";
export type Emotion = "curious" | "happy" | "hesitant" | "sad" | "neutral";
export type Uncertainty = "low" | "medium" | "high";
export type AiMode = "live" | "demo";

export interface NormalizedPoint { x: number; y: number; }
export interface StrokePoint extends NormalizedPoint { t: number; }

export interface Stroke {
  v: 1;
  stroke_id: string;
  session_id: string;
  owner: Owner;
  layer_id: string;
  created_at_ms: number;
  color: string;
  width: number;
  points: StrokePoint[];
  group_id: string;
  visibility: Visibility;
  revision: number;
}

export interface SemanticCandidate { label: string; confidence: number; }

export interface DrawingObject {
  v: 1;
  drawing_id: string;
  owner: Owner;
  stroke_ids: string[];
  bounds: { x: number; y: number; w: number; h: number };
  created_at_ms: number;
  last_modified_at_ms: number;
  semantic_candidates: SemanticCandidate[];
  transform: { x: number; y: number; scale: number; rotation: number };
  visibility: Visibility;
  revision: number;
}

export const PHASE_IDS = [
  "BOOT", "MEET", "IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT",
  "CO_CREATION", "FREE_PAUSE", "CHARACTER_RECALL", "PLAYER_MOMENT",
  "ENDING", "DONE",
] as const;
export type PhaseId = (typeof PHASE_IDS)[number];

export const EVENT_TYPES = [
  "PLAYER_STARTED_DRAWING", "PLAYER_FINISHED_DRAWING", "PLAYER_ADDED_STROKE",
  "PLAYER_UNDONE_STROKE", "PLAYER_MOVED_DRAWING", "PLAYER_SCALED_DRAWING",
  "PLAYER_HIDDEN_DRAWING", "PLAYER_RESTORED_DRAWING",
  "PLAYER_ACCEPTED_CHARACTER_DRAWING", "PLAYER_DECLINED_CHARACTER_DRAWING", "PLAYER_REMOVED_CHARACTER_DRAWING",
  "PLAYER_CORRECTED_INTERPRETATION", "PLAYER_SUBMITTED_DRAWING", "AI_RESPONSE_DROPPED",
  "CHARACTER_TRIED_DRAWING", "CHARACTER_USED_DRAWING", "CHARACTER_SAVED_DRAWING",
  "CHARACTER_GAVE_DRAWING", "CHARACTER_INVITED_PLAYER", "CHARACTER_ACTION_RESOLVED",
  "PHASE_ENTERED", "PHASE_COMPLETED", "SESSION_STARTED", "SESSION_EXPORTED", "PLAYER_ENDED_SESSION",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface GameEvent {
  v: 1;
  event_id: string;
  time_ms: number;
  phase_id: PhaseId;
  type: EventType;
  actor: Actor;
  drawing_id?: string;
  stroke_id?: string;
  payload: Record<string, unknown>;
}

export interface Memory {
  v: 1;
  memory_id: string;
  drawing_id: string;
  phase_origin: PhaseId;
  character_interpretation: string;
  character_action: string;
  player_response: string;
  outcome: string;
  evidence_event_ids: string[];
  candidate_for_recall: boolean;
  score: number;
  recalled: boolean;
}

export const CHARACTER_ACTIONS = [
  "IDLE", "LOOK_AT_POINTER", "LOOK_AT_DRAWING", "APPROACH_DRAWING",
  "LEAN_IN", "TILT_HEAD", "TRY_USE_DRAWING", "IMITATE_STROKE",
  "DRAW_ON_OWN_LAYER", "PICK_UP_DRAWING", "PUT_DOWN_DRAWING",
  "PUSH_DRAWING_TO_PLAYER", "HIDE_OWN_DRAWING", "INVITE_PLAYER",
  "HESITATE", "HAPPY_SMALL", "SAD_SMALL", "REFUSE_GENTLY",
  "WAIT_FOR_PLAYER", "SIT_WITH_PLAYER",
] as const;
export type CharacterActionId = (typeof CHARACTER_ACTIONS)[number];

export function isCharacterAction(v: string): v is CharacterActionId {
  return (CHARACTER_ACTIONS as readonly string[]).includes(v);
}

export interface ActionIntent {
  action: CharacterActionId;
  target_drawing_id: string | null;
  target_point: NormalizedPoint | null;
  duration_ms: number;
  emotion: Emotion;
  interruptible: boolean;
}

export interface AnalyzeMemoryContext { memory_id: string; summary: string; }

export interface AnalyzeRequest {
  request_id: string;
  session_id: string;
  phase_id: PhaseId;
  drawing_id: string;
  revision: number;
  owner: Owner;
  image_base64: string;
  context: {
    character_state: string;
    recent_events: string[];
    memories: AnalyzeMemoryContext[];
  };
  allowed_actions: CharacterActionId[];
}

export interface AnalyzeResponse {
  request_id: string;
  phase_id: PhaseId;
  drawing_id: string;
  revision: number;
  mode: AiMode;
  drawing_candidates: SemanticCandidate[];
  possible_intents: string[];
  suggested_action: CharacterActionId;
  target_drawing_id: string | null;
  target_point: NormalizedPoint | null;
  duration_ms: number;
  emotion: Emotion;
  memory_link_id: string | null;
  uncertainty: Uncertainty;
  fallback: boolean;
}

export interface ApiError { code: string; message: string; request_id: string; }
export interface HealthResponse { mode: AiMode; ai_available: boolean; reaction_mode?: "directed" | "legacy"; }
