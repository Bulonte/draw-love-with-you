import { CanvasSystem } from "./canvas/index.js";
import {
  CharacterController, CharacterStagePerformance, CharacterVisual, type CharacterDrawingPlan, type CharacterPerformanceScene,
} from "./character/index.js";
import { GameFlow, PhaseStateMachine, createPhaseHandlers, endingSummarySentence, getPhaseCopy } from "./game/index.js";
import {
  PHASE_BASELINES, RELATION_LABELS, RECIPE_BY_DECISION, buildReactionContext, choosePreferenceMotifs, deriveEmotionBaseline,
  giftTier, motifLabel, sharedExperience, type ReactionContext, type ReactionDecision, type ReactionRecipeId,
} from "./game/ReactionPolicy.js";
import { OccupancyGrid, computeAnchor, displayBounds, displayStrokes, expandReactionToPlan, localReaction, localRequestId, placeMotif, summarizeDrawing, type DisplayPoint, type MotifPlacement, type Rect } from "./character/layout/index.js";
import { getMotifDef } from "./character/motifs/index.js";
import type { MotifRelation } from "./character/motifs/types.js";
import { EventRecorder, MemoryBuilder, MemorySelector, memoryMotif } from "./memory/index.js";
import type { ActionIntent, CharacterActionId, DrawingObject, Emotion, GameEvent, PhaseId } from "./shared/contracts.js";
import { CHARACTER_ACTIONS } from "./shared/contracts.js";
import { AudioCuePlayer, type AudioCue } from "./audio/index.js";
import { HttpAiClient, ReactionClient, type AnalyzeResult, type ReactionClientInput } from "./ai/index.js";
import { AiDebugPanel } from "./debug/AiDebugPanel.js";

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof ctor)) throw new Error(`#${id} element is missing`);
  return element;
}

const canvas = requireElement("paper", HTMLCanvasElement);
const characterCanvas = requireElement("character-layer", HTMLCanvasElement);
const status = requireElement("status", HTMLElement);
const undoButton = requireElement("undo", HTMLButtonElement);
const restoreButton = requireElement("restore", HTMLButtonElement);
const acceptCharacterButton = requireElement("accept-character", HTMLButtonElement);
const removeCharacterButton = requireElement("remove-character", HTMLButtonElement);
const composeEndingButton = requireElement("compose-ending", HTMLButtonElement);
const finishDrawingButton = requireElement("finish-drawing", HTMLButtonElement);
const exportPngButton = requireElement("export-png", HTMLButtonElement);
const exportEventsButton = requireElement("export-events", HTMLButtonElement);
const memoryStatus = requireElement("memory-status", HTMLElement);
const phaseStatus = requireElement("phase-status", HTMLElement);
const phaseTitle = requireElement("phase-title", HTMLElement);
const phasePrompt = requireElement("phase-prompt", HTMLElement);
const eventLog = requireElement("event-log", HTMLPreElement);
const advancePhaseButton = requireElement("advance-phase", HTMLButtonElement);
const continueStoryButton = requireElement("continue-story", HTMLButtonElement);
const declineCharacterButton = document.createElement("button");
declineCharacterButton.type = "button";
declineCharacterButton.textContent = "先这样就好";
declineCharacterButton.hidden = true;
declineCharacterButton.className = "secondary";
continueStoryButton.insertAdjacentElement("beforebegin", declineCharacterButton);
const eventRecorder = new EventRecorder();
const memoryBuilder = new MemoryBuilder();
const memorySelector = new MemorySelector();
const audioCuePlayer = new AudioCuePlayer();
const characterPerformance = new CharacterStagePerformance();
const characterVisual = new CharacterVisual(characterCanvas, characterPerformance);
let canvasSystem: CanvasSystem | null = null;
let characterController: CharacterController | null = null;
const recalledMemoryIds = new Set<string>();
let sessionNumber = 1;
let activeAnalyze: AbortController | null = null;
let analyzeGeneration = 0;
let nextReactionRequest = 1;
const sessionSeed = 7919 + 17;
const preference = choosePreferenceMotifs(sessionSeed);
const reactionClient = new ReactionClient();
let reactionActive = false;
let reactionToken = 0;
let activeReaction: AbortController | null = null;
let endingStarted = false;
let endingTitleTimer: number | undefined;
const pendingReactionEvents: GameEvent[] = [];
const seenFactEventIds = new Set<string>();
const aiDebug = new AiDebugPanel(() => ({ phase: gameFlow.getCurrentPhase() ?? "BOOT", drawings: canvasSystem?.getDrawings().map((drawing) => ({ drawing_id: drawing.drawing_id, revision: drawing.revision })) ?? [], events: eventRecorder.getEvents().map((event) => `${event.event_id} ${event.type}`) }));
const aiStatus = document.createElement("p");
aiStatus.className = "status";
aiStatus.setAttribute("aria-live", "polite");
aiStatus.textContent = "AI 状态检查中……";
status.insertAdjacentElement("afterend", aiStatus);
let liveAiAvailable = false;
const aiClient = new HttpAiClient({ onState: (state) => {
  liveAiAvailable = state.mode === "live" && !state.fallback;
  const modeLabel = state.mode === "demo" ? "演示模式" : "在线模式";
  aiStatus.textContent = state.fallback
    ? `${modeLabel} · 本地降级动作${state.message ? `（${state.message}）` : ""}`
    : `${modeLabel} · 已连接`;
  aiDebug.updateMode(state.mode, state.fallback, state.message);
}, onTrace: (trace) => aiDebug.recordTrace(trace) });
void aiClient.getHealth().then((health) => {
  liveAiAvailable = health.mode === "live" && health.ai_available;
  const label = health.mode === "demo" ? "演示模式" : "在线模式";
  aiStatus.textContent = liveAiAvailable ? `${label} · AI 可用` : `${label} · 本地回应`;
  aiDebug.updateMode(health.mode, !liveAiAvailable);
}).catch(() => {
  liveAiAvailable = false;
  aiStatus.textContent = "服务未连接 · 使用本地回应";
  aiDebug.updateMode("demo", true, "服务未连接");
});

/** Semantic hint only: the reaction itself is driven by performReaction (ReactionDecision pipeline). */
function consumeAnalyzeResult(result: AnalyzeResult, generation: number, requestPhase: PhaseId, requestRevision: number, phaseInstance: number): void {
  const drawing = canvasSystem?.getDrawing(result.drawingId);
  if (generation !== analyzeGeneration || phaseStateMachine.getPhaseInstanceId() !== phaseInstance || result.phaseId !== requestPhase || result.revision !== requestRevision) return;
  if (!drawing || gameFlow.getCurrentPhase() !== result.phaseId || drawing.revision !== result.revision || drawing.owner !== "player" || drawing.visibility !== "visible") return;
  if (result.drawingCandidates.length > 0) {
    const labels = result.drawingCandidates.slice(0, 2).map((candidate) => `「${candidate.label}」`).join("或");
    status.textContent = result.uncertainty === "high"
      ? `小家伙不太确定画的是什么，只觉得有点像${labels}，于是先安静地看看。`
      : `小家伙觉得这张画有点像${labels}，正在想怎么回应。`;
  }
}

function analyzeDrawing(drawing: DrawingObject): void {
  if (!canvasSystem || drawing.owner !== "player" || drawing.visibility !== "visible") return;
  activeAnalyze?.abort();
  const generation = ++analyzeGeneration;
  const controller = new AbortController();
  activeAnalyze = controller;
  // Match maxAnalyzeImageDimension in server/analyze.go, including on high-DPI displays.
  const dataUrl = canvasSystem.exportPng(1024);
  const imageBase64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const phase = gameFlow.getCurrentPhase();
  if (!phase) return;
  const requestPhase = phase;
  const requestRevision = drawing.revision;
  const requestDrawingId = drawing.drawing_id;
  const requestPhaseInstance = phaseStateMachine.getPhaseInstanceId();
  void aiClient.analyze({
    sessionId: `run-${sessionNumber}`, phaseId: requestPhase, drawingId: requestDrawingId, revision: requestRevision,
    owner: drawing.owner, imageBase64, characterState: "curious", recentEvents: eventRecorder.getEvents().slice(-20).map((event) => event.type),
    memories: memoryBuilder.build(canvasSystem.getDrawings(), canvasSystem.getAllStrokes(), eventRecorder.getEvents()).slice(0, 3).map((memory) => ({ memory_id: memory.memory_id, summary: `${memory.character_interpretation}; ${memory.character_action}; ${memory.outcome}`.slice(0, 500) })),
    allowedActions: [...CHARACTER_ACTIONS],
  }, controller.signal).then((result) => consumeAnalyzeResult(result, generation, requestPhase, requestRevision, requestPhaseInstance)).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "AbortError") return;
  }).finally(() => {
    if (generation === analyzeGeneration && activeAnalyze === controller) activeAnalyze = null;
  });
}

function setCharacterVisualState(state: "idle" | "observing" | "trying" | "interrupted"): void {
  characterVisual.setState(state);
  if (state === "trying") characterPerformance.setScene("draw");
  else if (state === "observing") characterPerformance.setScene("observe");
  else if (state === "idle" && characterPerformance.getScene() === "draw") characterPerformance.setScene("idle");
}

function downloadFile(name: string, content: string, mimeType: string): void {
  const anchor = document.createElement("a");
  anchor.href = content.startsWith("data:") ? content : URL.createObjectURL(new Blob([content], { type: mimeType }));
  anchor.download = name;
  anchor.click();
  if (!content.startsWith("data:")) URL.revokeObjectURL(anchor.href);
}

const handlers = createPhaseHandlers();
const phaseStateMachine = new PhaseStateMachine(handlers);
const gameFlow = new GameFlow({
  phaseStateMachine,
  eventRecorder,
  onPhaseChanged: (phase) => {
    renderPhase(phase);
  },
});

characterController = new CharacterController({
  eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  getDrawings: () => canvasSystem?.getDrawings() ?? [],
  onStatus: (message) => { status.textContent = message; },
  tryUseDrawingMode: "perform_only",
  onActionStarted: (action, intent) => {
    // L2 scene fallback (kept for low-performance / reduced-motion environments).
    if (action === "PUSH_DRAWING_TO_PLAYER" || action === "PICK_UP_DRAWING" || action === "PUT_DOWN_DRAWING") characterPerformance.setScene("gift");
    else if (action === "SIT_WITH_PLAYER" || action === "WAIT_FOR_PLAYER") characterPerformance.setScene("wait");
    else if (action === "INVITE_PLAYER") characterPerformance.setScene("handoff");
    else if (action === "HESITATE") characterPerformance.setScene("habit-erase");
    else characterPerformance.setScene("observe");
    characterVisual.setState(action === "DRAW_ON_OWN_LAYER" || action === "IMITATE_STROKE" ? "trying" : "observing");
    // L1 keyframe clip with sound cues aligned by `at`.
    characterVisual.playClip(action, {
      durationMs: intent.duration_ms,
      targetPoint: intent.target_point ?? undefined,
      onSound: (cue) => audioCuePlayer.play(clipCueToAudioCue(cue)),
    });
  },
  onActionFinished: () => {
    audioCuePlayer.stop("character_draw");
    window.setTimeout(() => {
      flushPendingReactions();
      gameFlow.setInteractionState({ playerDrawing: canvasSystem?.isDrawing() ?? false, characterBusy: characterController?.isBusy() ?? false });
      processNewEvents();
      if (canvasSystem?.isDrawing() || characterController?.isBusy()) return;
      if (!reactionActive) {
        if (gameFlow.getCurrentPhase() === "ENDING") characterPerformance.setScene("ending");
        else if (gameFlow.getCurrentPhase() === "CHARACTER_RECALL") characterPerformance.setScene("recall");
        else setCharacterVisualState("idle");
      }
      if (gameFlow.update(0) || gameFlow.getCurrentPhase() !== "IDENTITY") return;
      const events = eventRecorder.getEvents();
      const last = events[events.length - 1];
      if (last?.type !== "CHARACTER_ACTION_RESOLVED" || last.phase_id !== "IDENTITY") return;
      if (last.payload.action === "INVITE_PLAYER" && last.payload.result === "completed") {
        status.textContent = "画一笔，再按「提交这张画」给它看。也可以先一起安静坐一会儿。";
        scheduleCompanionship();
      } else if (last.payload.action === "TRY_USE_DRAWING" && last.payload.result === "failed") sitTogether();
    }, 0);
  },
});

let quietTimer: number | undefined;

function sitTogether(): void {
  if (characterController?.act({ action: "SIT_WITH_PLAYER", target_drawing_id: null, target_point: null,
    duration_ms: 2200, emotion: "neutral", interruptible: true })) {
    characterPerformance.setScene("wait");
    setCharacterVisualState("observing");
    status.textContent = "小家伙收好笔，坐在你旁边，陪你一起看着纸面。";
  }
}

function scheduleCompanionship(): void {
  window.clearTimeout(quietTimer);
  const instance = phaseStateMachine.getPhaseInstanceId();
  quietTimer = window.setTimeout(() => {
    if (phaseStateMachine.getPhaseInstanceId() !== instance || canvasSystem?.isDrawing() || characterController?.isBusy()) return;
    sitTogether();
  }, 30000);
}

function renderPhase(phase: PhaseId): void {
  window.clearTimeout(quietTimer);
  window.clearTimeout(endingTitleTimer);
  analyzeGeneration += 1;
  reactionToken += 1;
  activeReaction?.abort();
  activeReaction = null;
  activeAnalyze?.abort();
  activeAnalyze = null;
  pendingReactionEvents.length = 0;
  if (phase !== "ENDING") endingStarted = false;
  audioCuePlayer.play(phase === "ENDING" ? "ending" : "phase_enter");
  const phaseScene: Partial<Record<PhaseId, CharacterPerformanceScene>> = {
    BOOT: "idle", MEET: "meet", IDENTITY: "point-self", GIFT_MISUNDERSTANDING: "offer",
    CHARACTER_HABIT: "habit", CO_CREATION: "draw", FREE_PAUSE: "wait",
    CHARACTER_RECALL: "recall", PLAYER_MOMENT: "reassure", ENDING: "ending", DONE: "ending",
  };
  characterPerformance.setScene(phaseScene[phase] ?? "idle");
  if (phase === "GIFT_MISUNDERSTANDING" || phase === "CHARACTER_HABIT" || phase === "CHARACTER_RECALL") audioCuePlayer.play("character_step");
  const copy = getPhaseCopy(phase);
  phaseTitle.textContent = copy.title;
  phasePrompt.textContent = copy.prompt;
  status.textContent = phase === "ENDING" ? "可以继续补画、导出作品，或不做任何事。" : phase === "DONE" ? "谢谢你把这段相遇留在纸上。你可以导出这张画和事件记录。" : copy.prompt;
  if (characterController?.isBusy()) characterController.interrupt();
  if (phase === "CHARACTER_RECALL") recallMemory();
  if (phase === "CO_CREATION") invitePlayerToDraw();
  if (phase === "ENDING") void performEnding();
  if (phase === "GIFT_MISUNDERSTANDING") void performGiftAndOffer();
  if (phase === "CHARACTER_HABIT") void performHabitPreference();
  if (phase === "MEET" || phase === "IDENTITY" || phase === "PLAYER_MOMENT") playLocalPhaseAction(phase);
  updatePhaseStatus(phase);
}

function busyNow(): boolean {
  return reactionActive || (characterController?.isBusy() ?? false);
}

function updatePhaseStatus(phase: PhaseId): void {
  const events = gameFlow.getEvents();
  const nextPhase = gameFlow.getNextPhase();
  const busy = busyNow() || canvasSystem?.isDrawing() === true;
  const hasVisibleCharacterDrawing = canvasSystem?.getDrawings().some((drawing) => drawing.owner === "character" && drawing.visibility === "visible") ?? false;
  const giftWindow = phase === "GIFT_MISUNDERSTANDING" || phase === "FREE_PAUSE";
  const canDecline = phase === "CO_CREATION" || (giftWindow && hasVisibleCharacterDrawing);
  phaseStatus.textContent = `${phase} · ${events.length} 件纸上记录`;
  advancePhaseButton.hidden = phase !== "ENDING";
  advancePhaseButton.disabled = phase === "DONE" || busy;
  advancePhaseButton.textContent = "安静地结束体验";
  continueStoryButton.hidden = phase !== "FREE_PAUSE";
  continueStoryButton.disabled = phase !== "FREE_PAUSE" || busy;
  declineCharacterButton.hidden = !canDecline;
  declineCharacterButton.disabled = !canDecline || busy;
  eventLog.textContent = events.slice(-8).map((event) => `${event.event_id} ${event.phase_id} ${event.type}${event.drawing_id ? ` ${event.drawing_id}` : ""}`).join("\n");
  if (!nextPhase && phase === "DONE") advancePhaseButton.disabled = true;
}

function playLocalPhaseAction(phase: PhaseId): void {
  const baseline = PHASE_BASELINES[phase];
  if (!baseline || !characterController) return;
  // PLAYER_MOMENT closes through SIT_WITH_PLAYER in PhaseCompletionEvaluator; everything else uses the baseline default.
  const action = phase === "PLAYER_MOMENT" ? "SIT_WITH_PLAYER" : baseline.defaultActions[0];
  if (!action) return;
  const intent: ActionIntent = {
    action,
    target_drawing_id: null,
    target_point: { x: 0.5, y: 0.5 },
    duration_ms: 900,
    emotion: baseline.defaultEmotion,
    interruptible: true,
  };
  if (characterController.act(intent)) {
    const scene = phase === "IDENTITY" ? "offer" : phase === "MEET" ? "meet" : phase === "PLAYER_MOMENT" ? "reassure" : "observe";
    characterPerformance.setScene(scene);
    characterVisual.setState("observing");
    status.textContent = phase === "MEET" ? "小家伙朝你的方向看过来。" : phase === "IDENTITY" ? "小家伙把笔推到你面前，等你画下第一笔。" : getPhaseCopy(phase).prompt;
  }
}

// ---------- M5: unified reaction pipeline (ReactionDecision -> CharacterDrawingPlan -> ActionRecipe) ----------

interface ReactionTarget {
  drawingId: string | null;
  bounds: Rect;
  strokes: DisplayPoint[][];
  revision: number | null;
  center: { x: number; y: number };
}

const BLANK_BOUNDS: Rect = { x: 0.33, y: 0.3, w: 0.34, h: 0.34 };
const RELATION_PREFERENCE: readonly MotifRelation[] = ["above", "right", "left", "below", "inside", "on"];
const CLIP_CUE_TO_AUDIO: Record<string, AudioCue> = {
  "soft-step": "character_step",
  "paper-rustle": "paper_touch",
  "pencil-lift": "pencil_up",
  "pencil-tap": "character_pencil",
  "paper-slide": "paper_move",
  "pencil-place": "pencil_down",
};

function clipCueToAudioCue(cue: string): AudioCue {
  return CLIP_CUE_TO_AUDIO[cue] ?? "paper_touch";
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function targetForDrawing(drawing: DrawingObject): ReactionTarget {
  const strokes = canvasSystem?.getAllStrokes() ?? [];
  const bounds = displayBounds(drawing, strokes);
  return {
    drawingId: drawing.drawing_id, bounds, strokes: displayStrokes(drawing, strokes), revision: drawing.revision,
    center: { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 },
  };
}

function targetForBlank(): ReactionTarget {
  return { drawingId: null, bounds: BLANK_BOUNDS, strokes: [], revision: null, center: { x: 0.5, y: 0.47 } };
}

function occupancyGrid(excludeDrawingId: string | null): OccupancyGrid {
  const grid = new OccupancyGrid();
  const strokes = canvasSystem?.getAllStrokes() ?? [];
  for (const drawing of canvasSystem?.getDrawings() ?? []) {
    if (drawing.visibility !== "visible" || drawing.drawing_id === excludeDrawingId) continue;
    grid.add(displayBounds(drawing, strokes));
    grid.addPoints(displayStrokes(drawing, strokes).flat());
  }
  return grid;
}

function placeForTarget(motif: string, relation: MotifRelation, target: ReactionTarget, seed: number): MotifPlacement | null {
  return placeMotif({
    motif, relation, anchor: computeAnchor(target.bounds, target.strokes, relation),
    bounds: target.bounds, grid: occupancyGrid(target.drawingId), seed,
  });
}

function placeForTargetAnyRelation(motif: string, target: ReactionTarget, seed: number): MotifPlacement | null {
  const def = getMotifDef(motif);
  if (!def) return null;
  for (const relation of RELATION_PREFERENCE) {
    if (!def.relations.includes(relation)) continue;
    const placement = placeForTarget(motif, relation, target, seed);
    if (placement) return placement;
  }
  return null;
}

function placeInBlank(motif: string, seed: number): MotifPlacement | null {
  return placeForTargetAnyRelation(motif, targetForBlank(), seed);
}

function reactionSentence(decision: ReactionDecision): string {
  const label = motifLabel(decision.motif);
  const place = RELATION_LABELS[decision.relation];
  switch (decision.decision) {
    case "add_detail": return `小家伙看了看你的画，在${place}添了${label}。`;
    case "relay": return `小家伙看了看你的画，在${place}接了${label}。`;
    case "echo": return `小家伙想起了${label}，又把它画在了你的画${place}。`;
    case "offer": return `小家伙把${label}留在你的画${place}，像是在等你决定。`;
    case "refuse": return "小家伙轻轻摇了摇头，把笔放了下来。";
    default: return "小家伙看了看你的画，歪着头想了想，先安静地等着。";
  }
}

function latestMemorySummary(): string {
  if (!canvasSystem) return "";
  const memories = memoryBuilder.build(canvasSystem.getDrawings(), canvasSystem.getAllStrokes(), eventRecorder.getEvents(), recalledMemoryIds);
  const selected = memorySelector.select(memories.filter((memory) => !memory.recalled), eventRecorder.getEvents());
  return selected ? `${selected.character_interpretation} ${selected.outcome}`.slice(0, 500) : "";
}

function reactionContext(phase: PhaseId, drawing: DrawingObject | null, drawingId: string, revision: number, evidenceEventIds?: readonly string[]): ReactionContext {
  const events = eventRecorder.getEvents();
  const strokes = canvasSystem?.getAllStrokes() ?? [];
  return buildReactionContext({
    phase, sessionId: `run-${sessionNumber}`, drawingId, revision,
    canvasRevision: canvasSystem?.getCanvasRevision() ?? 0,
    events, sessionSeed, preference,
    drawingSummary: drawing ? summarizeDrawing(drawing, strokes) : "no player drawing yet; canvas is mostly blank",
    memorySummary: latestMemorySummary(),
    ...(evidenceEventIds && evidenceEventIds.length > 0 ? { evidenceEventIds } : {}),
  });
}

interface PlanDrawResult { drawingId: string | null; completed: boolean; strokeCount: number }

/** Draws a CharacterDrawingPlan stroke by stroke with the planned timing (point.t in ms). */
async function drawPlanOnCanvas(plan: CharacterDrawingPlan, isBaseCurrent: () => boolean, expectedBaseRevision: number, onProgress?: (progress: number) => void): Promise<PlanDrawResult> {
  if (!canvasSystem) return { drawingId: null, completed: false, strokeCount: 0 };
  let drawingId: string | null = null;
  let started = 0;
  const validate = (): boolean => {
    if (!isBaseCurrent() || (canvasSystem?.isDrawing() ?? false)) return false;
    const revision = canvasSystem?.getCanvasRevision() ?? 0;
    // Before this stroke is added the canvas is at expectedBase + (started - 1); once added it is expectedBase + started.
    return revision === expectedBaseRevision + started - 1 || revision === expectedBaseRevision + started;
  };
  characterVisual.setState("trying");
  characterPerformance.setScene("draw");
  audioCuePlayer.play("character_draw");
  const totalMs = plan.strokes.reduce((sum, stroke) => sum + Math.max(120, (stroke.points[stroke.points.length - 1]?.t ?? 0) - (stroke.points[0]?.t ?? 0)), 0);
  characterVisual.playClip("DRAW_ON_OWN_LAYER", { durationMs: Math.min(5000, Math.max(600, totalMs)) });
  try {
    for (let index = 0; index < plan.strokes.length; index += 1) {
      if (!isBaseCurrent()) break;
      const stroke = plan.strokes[index]!;
      const points = stroke.points.map((point) => ({ ...point }));
      const report = (progress: number): void => {
        const tip = points[Math.min(points.length - 1, Math.max(0, Math.floor(progress * (points.length - 1))))]!;
        characterVisual.setDrawingTip({ x: tip.x, y: tip.y });
        onProgress?.(progress);
      };
      started += 1;
      if (drawingId) {
        const completed = await canvasSystem.drawCharacterPlanOnDrawing(drawingId, points, stroke.style, stroke.width, validate, report);
        if (!completed) return { drawingId, completed: false, strokeCount: started - 1 };
      } else {
        const result = await canvasSystem.drawCharacterPlanStroke(points, stroke.style, stroke.width, validate, report);
        if (!result) return { drawingId, completed: false, strokeCount: started - 1 };
        drawingId = result.drawingId;
        if (!result.completed) return { drawingId, completed: false, strokeCount: started };
      }
      if (index < plan.strokes.length - 1) await delay(120);
    }
    return { drawingId, completed: drawingId !== null, strokeCount: started };
  } finally {
    characterVisual.setDrawingTip(null);
    audioCuePlayer.stop("character_draw");
  }
}

interface RunReactionOptions {
  phase: PhaseId;
  target: ReactionTarget;
  decision: ReactionDecision;
  ctx: ReactionContext;
  placement: MotifPlacement;
  decisionSource: string;
  offerIncomplete?: boolean;
  recipeId?: ReactionRecipeId;
  isCurrent: () => boolean;
  /** Source drawing that gets the CHARACTER_TRIED_DRAWING record (null = skip). */
  attemptDrawingId: string | null;
  /** Record CHARACTER_GAVE_DRAWING + CHARACTER_INVITED_PLAYER for the new drawing. */
  announceGift: boolean;
  memoryId: string;
  payloadExtra?: Record<string, unknown>;
  finalStatus?: string;
}

/**
 * Expands the decision to a plan, plays the ActionRecipe (drawing at the recipe's drawingSlot) and
 * records the events. Returns the new character drawing id (or null when the character only observes).
 */
async function runReaction(options: RunReactionOptions): Promise<string | null> {
  if (!canvasSystem || !characterController) return null;
  const { decision, ctx, placement, phase, target, isCurrent } = options;
  const expanded = expandReactionToPlan(decision, ctx, { placement, offerIncomplete: options.offerIncomplete ?? false });
  if (expanded.kind === "observe") {
    await characterController.actAndWait({ action: "HESITATE", target_drawing_id: null, target_point: target.center, duration_ms: 900, emotion: decision.emotion, interruptible: true });
    if (isCurrent()) await characterController.actAndWait({ action: "WAIT_FOR_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1200, emotion: decision.emotion, interruptible: true });
    return null;
  }
  const plan = expanded.plan;
  const expectedBase = canvasSystem.getCanvasRevision();
  let drawnId: string | null = null;
  let drawnOk = false;
  const recipeId = options.recipeId ?? decision.recipe;
  await new Promise<void>((resolve) => {
    characterController?.playRecipe(recipeId, {
      targetDrawingId: target.drawingId,
      targetPoint: target.center,
      emotion: decision.emotion,
      onDrawingSlot: async () => {
        if (!isCurrent()) return false;
        status.textContent = "小家伙正慢慢画自己的回应……";
        const drawn = await drawPlanOnCanvas(plan, isCurrent, expectedBase, (progress) => {
          status.textContent = `小家伙正慢慢画自己的回应（${Math.round(progress * 100)}%）……`;
        });
        drawnId = drawn.drawingId;
        if (!drawn.completed || !drawn.drawingId || !isCurrent()) return false;
        if (options.attemptDrawingId) {
          // Evaluator compatibility: a completed TRY_USE_DRAWING on the source drawing closes this round.
          const resolution = await characterController!.actAndWait({
            action: "TRY_USE_DRAWING", target_drawing_id: options.attemptDrawingId, target_point: target.center,
            duration_ms: 420, emotion: decision.emotion, interruptible: true,
          });
          if (resolution !== "completed") return false;
        }
        drawnOk = true;
        return true;
      },
      onFinished: () => resolve(),
    });
  });
  if (!drawnOk || !drawnId || !isCurrent() || !canvasSystem.getDrawing(drawnId)) return null;
  const payloadBase = {
    motif: decision.motif, relation: decision.relation, recipe: recipeId, decision: decision.decision,
    decision_source: options.decisionSource, plan_request_id: decision.request_id, ...(options.payloadExtra ?? {}),
  };
  if (options.attemptDrawingId) {
    eventRecorder.record({
      type: "CHARACTER_TRIED_DRAWING", phase_id: phase, drawing_id: options.attemptDrawingId,
      payload: { ...payloadBase, memory_id: options.memoryId, evidence_event_ids: [...decision.evidence_event_ids] },
    });
  }
  if (options.announceGift) {
    eventRecorder.record({
      type: "CHARACTER_GAVE_DRAWING", phase_id: phase, drawing_id: drawnId,
      payload: { memory_id: options.memoryId, response_to_drawing_id: options.attemptDrawingId ?? target.drawingId, ...payloadBase },
    });
    eventRecorder.record({
      type: "CHARACTER_INVITED_PLAYER", phase_id: phase, drawing_id: drawnId,
      payload: { invitation: "keep_modify_or_leave", memory_id: options.memoryId, ...payloadBase },
    });
  }
  status.textContent = options.finalStatus ?? reactionSentence(decision);
  setCharacterVisualState("observing");
  return drawnId;
}

interface PerformReactionOptions {
  /** Pre-decided reaction (skips the AI request). */
  preset?: ReactionDecision;
  /** Echo hint for CHARACTER_RECALL. */
  echo?: { motif: string; relation?: MotifRelation };
  offerIncomplete?: boolean;
  memoryId?: string;
  payloadExtra?: Record<string, unknown>;
}

/**
 * Unified reaction pipeline for a player submission:
 * 1) immediately acts LOOK_AT_DRAWING (never waits for AI); 2) asks the AI art director in parallel and
 * falls back to the local rule table; 3) drops stale responses; 4) expands the decision to a plan and
 * plays the recipe (drawing at the drawingSlot).
 */
async function performReaction(phase: PhaseId, drawing: DrawingObject, options: PerformReactionOptions = {}): Promise<void> {
  if (!canvasSystem || !characterController || reactionActive) return;
  if (drawing.owner !== "player" || drawing.visibility !== "visible" || canvasSystem.isDrawing() || characterController.isBusy()) return;
  const token = ++reactionToken;
  const phaseInstance = phaseStateMachine.getPhaseInstanceId();
  const drawingId = drawing.drawing_id;
  const revision = drawing.revision;
  const target = targetForDrawing(drawing);
  const ctx = reactionContext(phase, drawing, drawingId, revision);
  const isCurrent = (): boolean =>
    token === reactionToken && gameFlow.getCurrentPhase() === phase && phaseStateMachine.getPhaseInstanceId() === phaseInstance
    && !(canvasSystem?.isDrawing() ?? false) && canvasSystem?.getDrawing(drawingId)?.visibility === "visible"
    && canvasSystem?.getDrawing(drawingId)?.revision === revision;
  const drop = (reason: string, requestId: string): void => {
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: phase, drawing_id: drawingId, payload: { stale: true, request_id: requestId, revision, reason } });
  };
  const memoryId = options.memoryId ?? `m-${drawingId}`;
  reactionActive = true;
  try {
    const emotion = deriveEmotionBaseline(phase, eventRecorder.getEvents());
    characterController.act({ action: "LOOK_AT_DRAWING", target_drawing_id: drawingId, target_point: target.center, duration_ms: 800, emotion, interruptible: true });
    status.textContent = "小家伙停下来，看着你的画……";
    setCharacterVisualState("observing");
    let decision = options.preset ?? null;
    let decisionSource = options.preset?.source === "live" ? "live" : options.preset ? "local_rule" : "local_rule";
    const requestId = localRequestId(nextReactionRequest++);
    if (!decision) {
      const controller = new AbortController();
      activeReaction = controller;
      const input: ReactionClientInput = {
        requestId, sessionId: ctx.sessionId, phaseId: phase, drawingId, revision, canvasRevision: ctx.canvasRevision,
        memoryId, evidenceEventIds: ctx.evidenceEventIds, memorySummary: ctx.memorySummary, drawingSummary: ctx.drawingSummary,
        allowedDecisions: ctx.allowedDecisions, allowedMotifs: ctx.allowedMotifs, allowedRelations: ctx.allowedRelations,
        allowedRecipes: ctx.allowedRecipes, allowedEmotions: ctx.allowedEmotions, allowedMotifRelations: ctx.allowedMotifRelations,
        preferredMotif: ctx.preferredMotif,
        ...(liveAiAvailable ? { canvasImageBase64: canvasSystem.exportPng(640).split(",")[1] } : {}),
      };
      const remote = await reactionClient.create(input, controller.signal).catch(() => null);
      if (activeReaction === controller) activeReaction = null;
      if (!isCurrent()) { drop("stale_after_decision", requestId); return; }
      if (remote && remote.request_id === requestId) {
        decision = remote;
        decisionSource = remote.source === "fallback" ? "fallback" : "live";
      } else {
        decision = localReaction({
          ctx, drawing, strokes: canvasSystem.getAllStrokes(),
          echoMotif: options.echo?.motif, echoRelation: options.echo?.relation, requestId, sessionId: ctx.sessionId,
        });
        decisionSource = "local_rule";
      }
    }
    if (!isCurrent()) { drop("stale_before_expand", requestId); return; }
    let placement = placeForTarget(decision.motif, decision.relation, target, ctx.turnIndex + 1);
    if (placement && placement.motif !== decision.motif) {
      // placeMotif may substitute a same-category motif when the primary one cannot fit.
      decision = { ...decision, motif: placement.motif };
    }
    if (!placement) {
      const anyRelation = placeForTargetAnyRelation(decision.motif, target, ctx.turnIndex + 1);
      if (anyRelation) { placement = anyRelation; decision = { ...decision, motif: anyRelation.motif, relation: anyRelation.relation }; }
    }
    if (!placement) {
      // No legal placement: only observe (hesitate -> wait), never draw over existing ink.
      await characterController.actAndWait({ action: "HESITATE", target_drawing_id: drawingId, target_point: target.center, duration_ms: 900, emotion: decision.emotion, interruptible: true });
      if (isCurrent()) await characterController.actAndWait({ action: "WAIT_FOR_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1200, emotion: decision.emotion, interruptible: true });
      status.textContent = "小家伙看了看你的画，歪着头想了想，先安静地等着。";
      return;
    }
    await runReaction({
      phase, target, decision, ctx, placement, decisionSource, isCurrent,
      offerIncomplete: options.offerIncomplete, recipeId: decision.recipe,
      attemptDrawingId: drawingId, announceGift: true, memoryId,
      payloadExtra: { anchor_drawing_id: drawingId, ...(options.payloadExtra ?? {}) },
    });
    if (phase === "PLAYER_MOMENT" && isCurrent() && !canvasSystem.isDrawing()) {
      await characterController.actAndWait({ action: "SIT_WITH_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1600, emotion: "neutral", interruptible: true });
    }
  } finally {
    if (reactionToken === token) reactionActive = false;
    processNewEvents();
  }
}

/** GIFT_MISUNDERSTANDING: four beats — hide/hesitate -> draw preference motif -> push -> wait. */
async function performGiftAndOffer(): Promise<void> {
  if (!canvasSystem || !characterController || reactionActive || gameFlow.getCurrentPhase() !== "GIFT_MISUNDERSTANDING") return;
  const phase = "GIFT_MISUNDERSTANDING" as const;
  const token = ++reactionToken;
  const phaseInstance = phaseStateMachine.getPhaseInstanceId();
  const isCurrent = (): boolean => token === reactionToken && gameFlow.getCurrentPhase() === phase && phaseStateMachine.getPhaseInstanceId() === phaseInstance && !(canvasSystem?.isDrawing() ?? false);
  reactionActive = true;
  try {
    const events = eventRecorder.getEvents();
    const tier = giftTier(sharedExperience(events));
    const baseMotif = preference.primary;
    const placement = placeInBlank(baseMotif, 5);
    if (!placement) {
      await characterController.actAndWait({ action: "HESITATE", target_drawing_id: null, target_point: null, duration_ms: 900, emotion: "hesitant", interruptible: true });
      if (isCurrent()) await characterController.actAndWait({ action: "WAIT_FOR_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1200, emotion: "hesitant", interruptible: true });
      return;
    }
    const ctx = reactionContext(phase, null, "gift", 1, events.slice(-4).map((event) => event.event_id));
    const decision: ReactionDecision = {
      v: 1, request_id: localRequestId(nextReactionRequest++), session_id: ctx.sessionId, phase_id: phase,
      drawing_id: "gift", revision: 1, decision: "offer", motif: placement.motif, relation: placement.relation,
      emotion: "curious", pause_ms: 350, recipe: "reaction.offer", evidence_event_ids: [...ctx.evidenceEventIds],
      mode: "demo", fallback: true, source: "local_rule",
    };
    const expanded = expandReactionToPlan(decision, ctx, { placement, offerIncomplete: tier === "preference" });
    if (expanded.kind !== "plan") return;
    // Beat 1 (hide): hesitate a moment before drawing the gift.
    await characterController.actAndWait({ action: "HESITATE", target_drawing_id: null, target_point: null, duration_ms: 800, emotion: "curious", interruptible: true });
    if (!isCurrent()) return;
    // Beat 2 (draw): the preference motif through the plan pipeline (never hardcoded points).
    status.textContent = "小家伙低头画起了什么……";
    const drawn = await drawPlanOnCanvas(expanded.plan, isCurrent, canvasSystem.getCanvasRevision());
    if (!drawn.completed || !drawn.drawingId || !isCurrent()) return;
    const giftId = drawn.drawingId;
    // Beat 3 (push): pick up, move the drawing toward the player (setDrawingTransform, never moveDrawing), push.
    const gift = canvasSystem.getDrawing(giftId);
    if (!gift) return;
    const giftCenter = { x: gift.bounds.x + gift.bounds.w / 2, y: gift.bounds.y + gift.bounds.h / 2 };
    const playerDrawing = canvasSystem.getDrawings().slice().reverse().find((item) => item.owner === "player" && item.visibility === "visible");
    const playerBounds = playerDrawing ? displayBounds(playerDrawing, canvasSystem.getAllStrokes()) : null;
    const targetCenter = playerBounds
      ? { x: Math.min(0.82, Math.max(0.14, playerBounds.x - 0.14)), y: Math.min(0.82, Math.max(0.18, playerBounds.y + playerBounds.h / 2)) }
      : { x: 0.3, y: 0.56 };
    await characterController.actAndWait({ action: "PICK_UP_DRAWING", target_drawing_id: giftId, target_point: giftCenter, duration_ms: 700, emotion: "happy", interruptible: true });
    if (!isCurrent()) return;
    canvasSystem.setDrawingTransform(giftId, { x: gift.transform.x + (targetCenter.x - giftCenter.x), y: gift.transform.y + (targetCenter.y - giftCenter.y), scale: 1 });
    const pushed = canvasSystem.getDrawing(giftId);
    const pushedCenter = pushed ? { x: pushed.bounds.x + pushed.bounds.w / 2, y: pushed.bounds.y + pushed.bounds.h / 2 } : targetCenter;
    const payload = {
      motif: decision.motif, relation: decision.relation, recipe: "reaction.offer", decision: "offer",
      decision_source: "preference", plan_request_id: decision.request_id, gift_tier: tier, offer_incomplete: tier === "preference",
    };
    eventRecorder.record({ type: "CHARACTER_GAVE_DRAWING", phase_id: phase, drawing_id: giftId, payload: { memory_id: `m-${giftId}`, ...payload } });
    await characterController.actAndWait({ action: "PUSH_DRAWING_TO_PLAYER", target_drawing_id: giftId, target_point: pushedCenter, duration_ms: 900, emotion: "happy", interruptible: true });
    if (!isCurrent()) return;
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: phase, drawing_id: giftId, payload: { invitation: "keep_modify_or_leave", ...payload } });
    // Beat 4 (wait): no countdown, no urging.
    status.textContent = tier === "preference"
      ? `小家伙把${motifLabel(decision.motif)}轻轻推到你这边，最后几笔还没画完。你可以补上，也可以先看看。`
      : `小家伙画下${motifLabel(decision.motif)}，把它推到你这边。你可以回赠一幅画，也可以先看看。`;
    await characterController.actAndWait({ action: "WAIT_FOR_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1200, emotion: "happy", interruptible: true });
  } finally {
    if (reactionToken === token) reactionActive = false;
    processNewEvents();
  }
}

/** CHARACTER_HABIT: shows the session's preference motif, then hesitates (with the eraser sound). */
async function performHabitPreference(): Promise<void> {
  if (!canvasSystem || !characterController || reactionActive || gameFlow.getCurrentPhase() !== "CHARACTER_HABIT") return;
  const phase = "CHARACTER_HABIT" as const;
  const token = ++reactionToken;
  const phaseInstance = phaseStateMachine.getPhaseInstanceId();
  const isCurrent = (): boolean => token === reactionToken && gameFlow.getCurrentPhase() === phase && phaseStateMachine.getPhaseInstanceId() === phaseInstance && !(canvasSystem?.isDrawing() ?? false);
  reactionActive = true;
  try {
    const events = eventRecorder.getEvents();
    const placement = placeInBlank(preference.primary, 3);
    if (!placement) {
      await characterController.actAndWait({ action: "HESITATE", target_drawing_id: null, target_point: null, duration_ms: 900, emotion: "happy", interruptible: true });
      return;
    }
    const ctx = reactionContext(phase, null, "habit", 1, events.slice(-4).map((event) => event.event_id));
    const decision: ReactionDecision = {
      v: 1, request_id: localRequestId(nextReactionRequest++), session_id: ctx.sessionId, phase_id: phase,
      drawing_id: "habit", revision: 1, decision: "offer", motif: placement.motif, relation: placement.relation,
      emotion: "happy", pause_ms: 300, recipe: "reaction.offer", evidence_event_ids: [...ctx.evidenceEventIds],
      mode: "demo", fallback: true, source: "local_rule",
    };
    const expanded = expandReactionToPlan(decision, ctx, { placement });
    if (expanded.kind !== "plan") return;
    status.textContent = "小家伙想在纸上画一点自己习惯的东西……";
    const drawn = await drawPlanOnCanvas(expanded.plan, isCurrent, canvasSystem.getCanvasRevision());
    if (!drawn.completed || !drawn.drawingId || !isCurrent()) return;
    const habitId = drawn.drawingId;
    eventRecorder.record({
      type: "CHARACTER_TRIED_DRAWING", phase_id: phase, drawing_id: habitId,
      payload: { motif: decision.motif, relation: decision.relation, recipe: "habit.show_preference", decision: "offer", decision_source: "preference", plan_request_id: decision.request_id },
    });
    characterVisual.setState("observing");
    characterPerformance.setScene("habit-erase");
    audioCuePlayer.play("erase");
    await characterController.actAndWait({ action: "HESITATE", target_drawing_id: habitId, target_point: null, duration_ms: 900, emotion: "happy", interruptible: true });
    status.textContent = `小家伙画了${motifLabel(decision.motif)}，又有点犹豫。你可以留下它、补一笔，或让它自己决定。`;
  } finally {
    if (reactionToken === token) reactionActive = false;
    processNewEvents();
  }
}

function invitePlayerToDraw(): void {
  const existing = canvasSystem?.getDrawings().find((item) => item.owner === "character" && item.visibility === "visible");
  if (existing) {
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CO_CREATION", drawing_id: existing.drawing_id, payload: { invitation: "continue_together" } });
    status.textContent = "小家伙把笔放在一旁，邀请你接着画。";
    processNewEvents();
    return;
  }
  if (!canvasSystem) return;
  status.textContent = "小家伙正在纸上留下一段未完成的形状……";
  setCharacterVisualState("trying");
  audioCuePlayer.play("character_draw");
  void canvasSystem.drawCharacterSeed().then((drawing) => {
    if (gameFlow.getCurrentPhase() !== "CO_CREATION") return;
    if (!drawing) {
      eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CO_CREATION", payload: { invitation: "continue_together", seed: "fallback_unavailable" } });
      status.textContent = "小家伙在纸上留下了一个想法，邀请你添上一笔，也可以只看看。";
    } else {
      status.textContent = "小家伙留下一段未完成的形状，邀请你接着画。";
    }
    processNewEvents();
  }).finally(() => {
    audioCuePlayer.stop("character_draw");
    if (gameFlow.getCurrentPhase() === "CO_CREATION") setCharacterVisualState("idle");
  });
}

/** ENDING: half-drawn echo of the most important motif + real-event keyword summary + title reveal. */
function completedCharacterDrawing(events: readonly GameEvent[]): boolean {
  const characterDrawingIds = new Set(events.filter((event) => event.type === "CHARACTER_GAVE_DRAWING" && event.drawing_id).map((event) => event.drawing_id));
  return events.some((event) => event.type === "PLAYER_ADDED_STROKE" && event.drawing_id !== undefined && characterDrawingIds.has(event.drawing_id));
}

async function performEnding(): Promise<void> {
  if (!canvasSystem || !characterController || reactionActive || endingStarted || gameFlow.getCurrentPhase() !== "ENDING") return;
  endingStarted = true;
  const token = ++reactionToken;
  const phaseInstance = phaseStateMachine.getPhaseInstanceId();
  const isCurrent = (): boolean => token === reactionToken && gameFlow.getCurrentPhase() === "ENDING" && phaseStateMachine.getPhaseInstanceId() === phaseInstance && !(canvasSystem?.isDrawing() ?? false);
  reactionActive = true;
  try {
    const events = eventRecorder.getEvents();
    const memories = memoryBuilder.build(canvasSystem.getDrawings(), canvasSystem.getAllStrokes(), events, recalledMemoryIds);
    const bestMemory = [...memories].sort((left, right) => right.score - left.score)[0];
    const remembered = bestMemory ? memoryMotif(bestMemory, events) : null;
    const motif = remembered?.motif ?? preference.primary;
    const placement = placeInBlank(motif, 11);
    if (placement) {
      const ctx = reactionContext("ENDING", null, "ending", 1, events.slice(-4).map((event) => event.event_id));
      const decision: ReactionDecision = {
        v: 1, request_id: localRequestId(nextReactionRequest++), session_id: ctx.sessionId, phase_id: "ENDING",
        drawing_id: "ending", revision: 1, decision: "offer", motif: placement.motif, relation: placement.relation,
        emotion: "happy", pause_ms: 400, recipe: RECIPE_BY_DECISION.offer, evidence_event_ids: [...ctx.evidenceEventIds],
        mode: "demo", fallback: true, source: "local_rule",
      };
      const expanded = expandReactionToPlan(decision, ctx, { placement, offerIncomplete: true });
      if (expanded.kind === "plan") {
        await characterController.actAndWait({ action: "LOOK_AT_DRAWING", target_drawing_id: null, target_point: { x: placement.x + placement.w / 2, y: placement.y + placement.h / 2 }, duration_ms: 800, emotion: "happy", interruptible: true });
        if (isCurrent()) {
          status.textContent = "小家伙想最后再画一次……";
          const drawn = await drawPlanOnCanvas(expanded.plan, isCurrent, canvasSystem.getCanvasRevision());
          if (drawn.completed && drawn.drawingId && isCurrent()) {
            const newId = drawn.drawingId;
            eventRecorder.record({
              type: "CHARACTER_GAVE_DRAWING", phase_id: "ENDING", drawing_id: newId,
              payload: { memory_id: bestMemory?.memory_id ?? "m-ending", response_to_drawing_id: bestMemory?.drawing_id ?? null, motif: decision.motif, relation: decision.relation, recipe: "ending.half_echo", decision: "offer", decision_source: "ending", offer_incomplete: true },
            });
            eventRecorder.record({
              type: "CHARACTER_INVITED_PLAYER", phase_id: "ENDING", drawing_id: newId,
              payload: { invitation: "complete_last_stroke", motif: decision.motif, relation: decision.relation, recipe: "ending.half_echo" },
            });
            await characterController.actAndWait({ action: "INVITE_PLAYER", target_drawing_id: newId, target_point: { x: placement.x + placement.w / 2, y: placement.y + placement.h / 2 }, duration_ms: 900, emotion: "happy", interruptible: true });
          }
        }
      }
    }
    if (isCurrent()) {
      const sentence = endingSummarySentence(events);
      status.textContent = sentence;
      phasePrompt.textContent = sentence;
      await characterController.actAndWait({ action: "WAIT_FOR_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 1400, emotion: "happy", interruptible: true });
    }
    if (isCurrent()) {
      await characterController.actAndWait({ action: "SIT_WITH_PLAYER", target_drawing_id: null, target_point: null, duration_ms: 2400, emotion: "happy", interruptible: true });
    }
    if (isCurrent()) {
      endingTitleTimer = window.setTimeout(() => {
        if (gameFlow.getCurrentPhase() !== "ENDING") return;
        phaseTitle.textContent = "我爱你，怎么画？";
        phasePrompt.textContent = "画完了，我们就在这里。";
        void heartHighlight(token, phaseInstance);
      }, 3600);
    }
  } finally {
    if (reactionToken === token) reactionActive = false;
    processNewEvents();
  }
}

/** Optional ending highlight: only when sharedExperience >= 6 and the player completed a character drawing. */
async function heartHighlight(token: number, phaseInstance: number): Promise<void> {
  if (!canvasSystem || !characterController || reactionActive || gameFlow.getCurrentPhase() !== "ENDING") return;
  const events = eventRecorder.getEvents();
  if (sharedExperience(events) < 6 || !completedCharacterDrawing(events)) return;
  const placement = placeInBlank("heart", 13);
  if (!placement) return;
  const isCurrent = (): boolean => token === reactionToken && gameFlow.getCurrentPhase() === "ENDING" && phaseStateMachine.getPhaseInstanceId() === phaseInstance && !(canvasSystem?.isDrawing() ?? false);
  reactionActive = true;
  try {
    const ctx = reactionContext("ENDING", null, "ending-heart", 1, events.slice(-4).map((event) => event.event_id));
    const decision: ReactionDecision = {
      v: 1, request_id: localRequestId(nextReactionRequest++), session_id: ctx.sessionId, phase_id: "ENDING",
      drawing_id: "ending-heart", revision: 1, decision: "offer", motif: placement.motif, relation: placement.relation,
      emotion: "happy", pause_ms: 300, recipe: RECIPE_BY_DECISION.offer, evidence_event_ids: [...ctx.evidenceEventIds],
      mode: "demo", fallback: true, source: "local_rule",
    };
    const expanded = expandReactionToPlan(decision, ctx, { placement });
    if (expanded.kind !== "plan") return;
    await characterController.actAndWait({ action: "HAPPY_SMALL", target_drawing_id: null, target_point: null, duration_ms: 700, emotion: "happy", interruptible: true });
    if (!isCurrent()) return;
    const drawn = await drawPlanOnCanvas(expanded.plan, isCurrent, canvasSystem.getCanvasRevision());
    if (drawn.drawingId && isCurrent()) {
      eventRecorder.record({
        type: "CHARACTER_GAVE_DRAWING", phase_id: "ENDING", drawing_id: drawn.drawingId,
        payload: { motif: "heart", relation: decision.relation, recipe: "ending.heart_highlight", decision: "offer", decision_source: "ending_highlight" },
      });
      status.textContent = "小家伙开心地画了一颗小小的心，留在纸的角落。";
    }
  } finally {
    if (reactionToken === token) reactionActive = false;
    processNewEvents();
  }
}

// ---------- onFactsChanged reactions: player's response to a character drawing ----------

interface FactsStep { action: CharacterActionId; durationMs: number; targetDrawing: boolean }

function factsStepsFor(event: GameEvent): { steps: FactsStep[]; emotion: Emotion; message: string } | null {
  switch (event.type) {
    case "PLAYER_ACCEPTED_CHARACTER_DRAWING":
      return { steps: [{ action: "HAPPY_SMALL", durationMs: 900, targetDrawing: false }, { action: "WAIT_FOR_PLAYER", durationMs: 1200, targetDrawing: false }], emotion: "happy", message: "小家伙开心地晃了一下，安静地等着你。" };
    case "PLAYER_ADDED_STROKE":
      return { steps: [{ action: "LOOK_AT_DRAWING", durationMs: 800, targetDrawing: true }, { action: "TILT_HEAD", durationMs: 700, targetDrawing: true }, { action: "SIT_WITH_PLAYER", durationMs: 1600, targetDrawing: false }], emotion: "curious", message: "小家伙凑近看了看你补的那一笔，安静地坐在你旁边。" };
    case "PLAYER_MOVED_DRAWING":
    case "PLAYER_SCALED_DRAWING":
      return { steps: [{ action: "HAPPY_SMALL", durationMs: 700, targetDrawing: true }, { action: "WAIT_FOR_PLAYER", durationMs: 1000, targetDrawing: false }], emotion: "happy", message: "小家伙看着被挪了挪的画，轻轻笑了一下。" };
    case "PLAYER_REMOVED_CHARACTER_DRAWING":
    case "PLAYER_HIDDEN_DRAWING":
      return { steps: [{ action: "SAD_SMALL", durationMs: 900, targetDrawing: false }, { action: "WAIT_FOR_PLAYER", durationMs: 1200, targetDrawing: false }], emotion: "sad", message: "小家伙有点失落，但没有把画收回去，只是安静地等着。" };
    case "PLAYER_DECLINED_CHARACTER_DRAWING":
      return { steps: [{ action: "TILT_HEAD", durationMs: 700, targetDrawing: true }, { action: "WAIT_FOR_PLAYER", durationMs: 1000, targetDrawing: false }], emotion: "hesitant", message: "小家伙歪了歪头，把画留在纸上，等你决定。" };
    case "PLAYER_RESTORED_DRAWING":
      return { steps: [{ action: "HAPPY_SMALL", durationMs: 800, targetDrawing: true }, { action: "WAIT_FOR_PLAYER", durationMs: 1200, targetDrawing: false }], emotion: "happy", message: "小家伙看到画又回来了，开心地晃了一下。" };
    default:
      return null;
  }
}

function isCharacterDrawingEvent(event: GameEvent, drawings: readonly DrawingObject[]): boolean {
  if (event.type === "PLAYER_REMOVED_CHARACTER_DRAWING" || event.type === "PLAYER_HIDDEN_DRAWING" || event.type === "PLAYER_DECLINED_CHARACTER_DRAWING") return true;
  if (!event.drawing_id) return false;
  return drawings.some((drawing) => drawing.drawing_id === event.drawing_id && drawing.owner === "character");
}

async function playFactsReaction(event: GameEvent): Promise<void> {
  if (!characterController || !canvasSystem) return;
  const plan = factsStepsFor(event);
  if (!plan) return;
  if (gameFlow.getCurrentPhase() !== event.phase_id) return;
  const drawing = event.drawing_id ? canvasSystem.getDrawing(event.drawing_id) : null;
  const targetDrawingId = drawing && drawing.visibility === "visible" ? drawing.drawing_id : null;
  const targetPoint = drawing && drawing.visibility === "visible"
    ? { x: drawing.bounds.x + drawing.bounds.w / 2, y: drawing.bounds.y + drawing.bounds.h / 2 }
    : null;
  const token = reactionToken;
  reactionActive = true;
  try {
    for (const step of plan.steps) {
      if (token !== reactionToken || canvasSystem.isDrawing() || gameFlow.getCurrentPhase() !== event.phase_id) break;
      const result = await characterController.actAndWait({
        action: step.action,
        target_drawing_id: step.targetDrawing ? targetDrawingId : null,
        target_point: step.targetDrawing ? targetPoint : null,
        duration_ms: step.durationMs, emotion: plan.emotion, interruptible: true,
      });
      if (result !== "completed") break;
    }
    status.textContent = plan.message;
  } finally {
    if (token === reactionToken) reactionActive = false;
    processNewEvents();
  }
}

function flushPendingReactions(): void {
  if (!canvasSystem || !characterController || reactionActive || characterController.isBusy() || canvasSystem.isDrawing()) return;
  while (pendingReactionEvents.length > 0) {
    const next = pendingReactionEvents.shift()!;
    if (gameFlow.getCurrentPhase() !== next.phase_id) continue;
    void playFactsReaction(next);
    return;
  }
}

function collectFactReactions(drawings: readonly DrawingObject[], events: readonly GameEvent[]): void {
  for (const event of events) {
    if (seenFactEventIds.has(event.event_id)) continue;
    seenFactEventIds.add(event.event_id);
    if (!factsStepsFor(event) || !isCharacterDrawingEvent(event, drawings)) continue;
    const phase = event.phase_id;
    if (phase === "BOOT" || phase === "MEET" || phase === "DONE") continue;
    // Waiting window: only when a character drawing exists on this paper.
    if (!drawings.some((drawing) => drawing.owner === "character")) continue;
    pendingReactionEvents.push(event);
  }
}

/** CHARACTER_RECALL: echoes the selected memory's motif (or the preference motif) through the reaction pipeline. */
function recallMemory(): void {
  if (!canvasSystem || !characterController || reactionActive) return;
  const events = eventRecorder.getEvents();
  const drawings = canvasSystem.getDrawings();
  const strokes = canvasSystem.getAllStrokes();
  const memories = memoryBuilder.build(drawings, strokes, events, recalledMemoryIds);
  const memory = memorySelector.select(memories.filter((item) => !item.recalled), events);
  if (!memory) {
    status.textContent = "这次还没有一段可回想的共同经历。你可以继续画，和小家伙再相处一会儿。";
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CHARACTER_RECALL", payload: { invitation: "sit_together" } });
    sitTogether();
    canvasSystem.refreshFacts();
    return;
  }
  recalledMemoryIds.add(memory.memory_id);
  const remembered = memoryMotif(memory, events);
  const original = canvasSystem.getDrawing(memory.drawing_id);
  const visibleOriginal = original && original.visibility === "visible" ? original : null;
  const target = visibleOriginal ? targetForDrawing(visibleOriginal) : targetForBlank();
  const motif = remembered?.motif ?? preference.primary;
  const placement = (remembered?.relation ? placeForTarget(motif, remembered.relation, target, 3) : null) ?? placeForTargetAnyRelation(motif, target, 3);
  if (!placement) {
    status.textContent = "小家伙想起了什么，又歪着头想了想，最后只是安静地坐在你旁边。";
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CHARACTER_RECALL", payload: { invitation: "sit_together", memory_id: memory.memory_id } });
    sitTogether();
    canvasSystem.refreshFacts();
    return;
  }
  const ctx = reactionContext("CHARACTER_RECALL", visibleOriginal, visibleOriginal?.drawing_id ?? memory.drawing_id, visibleOriginal?.revision ?? 1);
  const decision: ReactionDecision = {
    v: 1, request_id: localRequestId(nextReactionRequest++), session_id: ctx.sessionId, phase_id: "CHARACTER_RECALL",
    drawing_id: visibleOriginal?.drawing_id ?? memory.drawing_id, revision: visibleOriginal?.revision ?? 1,
    decision: "echo", motif: placement.motif, relation: placement.relation, emotion: "happy",
    pause_ms: 400, recipe: RECIPE_BY_DECISION.echo, evidence_event_ids: [...ctx.evidenceEventIds],
    mode: "demo", fallback: true, source: "local_rule",
  };
  const token = ++reactionToken;
  const phaseInstance = phaseStateMachine.getPhaseInstanceId();
  const isCurrent = (): boolean => token === reactionToken && gameFlow.getCurrentPhase() === "CHARACTER_RECALL" && phaseStateMachine.getPhaseInstanceId() === phaseInstance && !(canvasSystem?.isDrawing() ?? false);
  reactionActive = true;
  void (async () => {
    try {
      await runReaction({
        phase: "CHARACTER_RECALL", target, decision, ctx, placement, decisionSource: "local_rule", isCurrent,
        recipeId: RECIPE_BY_DECISION.echo, attemptDrawingId: visibleOriginal?.drawing_id ?? null, announceGift: true,
        memoryId: memory.memory_id, payloadExtra: { echo_memory_id: memory.memory_id, echoed_motif: remembered?.motif ?? null },
        finalStatus: `小家伙想起了${motifLabel(decision.motif)}，又把它画了一遍。你可以看看它，也可以接着画。`,
      });
    } finally {
      if (reactionToken === token) reactionActive = false;
      processNewEvents();
    }
  })();
}
canvasSystem = new CanvasSystem({
  canvas, status, undoButton, finishDrawingButton, eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  onCharacterStrokeAdded: () => { processNewEvents(); canvasSystem?.refreshFacts(); },
  onPlayerStartedDrawing: () => {
    gameFlow.setInteractionState({ playerDrawing: true, characterBusy: characterController?.isBusy() ?? false });
    window.clearTimeout(quietTimer);
    analyzeGeneration += 1;
    reactionToken += 1;
    activeReaction?.abort();
    activeReaction = null;
    activeAnalyze?.abort();
    activeAnalyze = null;
    audioCuePlayer.play("paper_touch");
    const interrupted = characterController?.isBusy() ?? false;
    canvasSystem?.cancelCharacterDrawing();
    characterController?.interrupt();
    audioCuePlayer.play(interrupted ? "pencil_up" : "pencil_down");
    if (interrupted) {
      audioCuePlayer.stop("character_draw");
      status.textContent = "小家伙停下动作，让出纸面。";
      setCharacterVisualState("interrupted");
    } else {
      audioCuePlayer.play("drawing_start");
    }
  },
  onPlayerFinishedDrawing: (drawing) => {
    audioCuePlayer.play("pencil_up");
    audioCuePlayer.play("drawing_stop");
    audioCuePlayer.stop("drawing_start");
    gameFlow.setInteractionState({ playerDrawing: false, characterBusy: characterController?.isBusy() ?? false });
    const phase = gameFlow.getCurrentPhase();
    if (!phase) return;
    const events = eventRecorder.getEvents();
    const last = events[events.length - 1];
    window.clearTimeout(quietTimer);
    if (last?.type === "PLAYER_SUBMITTED_DRAWING" && ["IDENTITY", "GIFT_MISUNDERSTANDING", "CO_CREATION", "FREE_PAUSE"].includes(phase)) {
      analyzeDrawing(drawing);
      if (phase === "GIFT_MISUNDERSTANDING") {
        // The offer is still waiting for the player; keep performing the gift window and only react after the wait.
        processNewEvents();
        flushPendingReactions();
        return;
      }
      void performReaction(phase, drawing);
    } else {
      if (phase === "IDENTITY" && events.some(e => e.phase_id === phase && e.type === "CHARACTER_ACTION_RESOLVED" && e.payload.action === "INVITE_PLAYER" && e.payload.result === "completed")) scheduleCompanionship();
      else if (["MEET", "IDENTITY", "CHARACTER_HABIT", "PLAYER_MOMENT"].includes(phase)) playLocalPhaseAction(phase);
      else if (phase === "CHARACTER_RECALL") sitTogether();
      processNewEvents();
      flushPendingReactions();
    }
  },
  onPlayerMovedDrawing: (drawing) => {
    if (drawing.owner === "character") processNewEvents();
  },
  onFactsChanged: (drawings, strokes, events) => {
    const memories = memoryBuilder.build(drawings, strokes, events, recalledMemoryIds);
    const selected = memorySelector.select(memories.filter((memory) => !memory.recalled), events);
    memoryStatus.textContent = selected ? `${memories.length} 条纸上记忆` : "这张纸还在等第一段共同记忆。";
    updatePhaseStatus(gameFlow.getCurrentPhase() ?? "BOOT");
    collectFactReactions(drawings, events);
    flushPendingReactions();
  },
});

let processedEventCount = 0;
function processNewEvents(): void {
  const events = eventRecorder.getEvents();
  gameFlow.setInteractionState({ playerDrawing: canvasSystem?.isDrawing() ?? false, characterBusy: characterController?.isBusy() ?? false });
  const fresh = events.slice(processedEventCount);
  processedEventCount = events.length;
  for (const event of fresh) {
    if (gameFlow.handleEvent(event)) break;
  }
  const phase = gameFlow.getCurrentPhase();
  if (phase) updatePhaseStatus(phase);
}

undoButton.addEventListener("click", () => { canvasSystem?.undoLastStroke(); });
restoreButton.addEventListener("click", () => {
  const restoredCharacter = canvasSystem?.restoreCharacterDrawing();
  if (restoredCharacter) { status.textContent = "小家伙刚才的画回到纸上了。"; processNewEvents(); return; }
  status.textContent = canvasSystem?.restoreLastHiddenStroke() ? "刚才隐藏的一笔回到纸上了。" : "现在没有可以恢复的笔迹。";
});
finishDrawingButton.addEventListener("click", () => {
  const drawing = canvasSystem?.finishCurrentDrawing();
  if (!drawing && !characterController?.isBusy()) status.textContent = "先在纸上画一笔，再提交这张画。";
});
acceptCharacterButton.addEventListener("click", () => {
  const drawing = canvasSystem?.acceptCharacterDrawing();
  status.textContent = drawing ? "你让小家伙的画留在纸上了。" : "小家伙还没有留下可以接受的画。";
});
removeCharacterButton.addEventListener("click", () => {
  status.textContent = canvasSystem?.removeLatestCharacterDrawing() ? "小家伙的画暂时离开了纸面，原始笔迹仍保留在记录中。" : "没有可以移除的小家伙画作。";
});
composeEndingButton.addEventListener("click", () => {
  const drawings = canvasSystem?.getDrawings() ?? [];
  const strokes = canvasSystem?.getAllStrokes() ?? [];
  const visibleDrawingIds = new Set(drawings.filter((drawing) => drawing.visibility === "visible").map((drawing) => drawing.drawing_id));
  const endingStrokes = strokes.filter((stroke) => visibleDrawingIds.has(stroke.group_id) && stroke.visibility === "visible");
  if (endingStrokes.length === 0) {
    status.textContent = "纸上还没有线条。你可以留白结束，也可以继续画。";
    return;
  }
  const latest = endingStrokes[endingStrokes.length - 1];
  if (latest) canvasSystem?.selectDrawing(latest.group_id);
  status.textContent = `${endingStrokes.length} 笔真实线条留在最后的画面里。可以继续补画，或安静地结束。`;
});
exportPngButton.addEventListener("click", () => {
  if (!canvasSystem) return;
  downloadFile("drawing.png", canvasSystem.exportPng(), "image/png");
  eventRecorder.record({ type: "SESSION_EXPORTED", phase_id: gameFlow.getCurrentPhase() ?? "BOOT", payload: { format: "png" } });
});
exportEventsButton.addEventListener("click", () => { if (canvasSystem) downloadFile("events.jsonl", canvasSystem.exportJsonl(), "application/jsonl"); });
declineCharacterButton.addEventListener("click", () => {
  if (canvasSystem?.declineCharacterDrawing()) {
    status.textContent = "小家伙把未完成的形状留在纸上，你可以继续看，也可以添上一笔。";
    processNewEvents();
  }
});
continueStoryButton.addEventListener("click", () => {
  if (gameFlow.getCurrentPhase() !== "FREE_PAUSE" || canvasSystem?.isDrawing() || characterController?.isBusy()) return;
  eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "FREE_PAUSE", payload: { invitation: "continue_to_recall", response: "accepted" } });
  sitTogether();
  processNewEvents();
});

advancePhaseButton.addEventListener("click", () => {
  if (canvasSystem?.isDrawing() || characterController?.isBusy()) return;
  if (gameFlow.getCurrentPhase() !== "ENDING") return;
  eventRecorder.record({ type: "PLAYER_ENDED_SESSION", phase_id: "ENDING", payload: { reason: "explicit_end" } });
  processNewEvents();
});

gameFlow.start();
processNewEvents();
window.addEventListener("pagehide", () => {
  characterVisual.dispose();
  activeReaction?.abort();
  activeAnalyze?.abort();
});
