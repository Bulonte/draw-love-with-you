import { CanvasSystem } from "./canvas/index.js";
import { CharacterController, CharacterStagePerformance, CharacterVisual, OFFLINE_PLAN_FIXTURES, validateCharacterDrawingPlan, type CharacterDrawingPlanIdentity, type CharacterPerformanceScene } from "./character/index.js";
import { GameFlow, PhaseStateMachine, createPhaseHandlers, getPhaseCopy } from "./game/index.js";
import { EventRecorder, MemoryBuilder, MemorySelector } from "./memory/index.js";
import type { ActionIntent, DrawingObject, PhaseId } from "./shared/contracts.js";
import { CHARACTER_ACTIONS } from "./shared/contracts.js";
import { AudioCuePlayer } from "./audio/index.js";
import { DrawingPlanClient, HttpAiClient, type AnalyzeResult } from "./ai/index.js";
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
let activePlanToken = 0;
let nextPlanRequest = 1;
const aiDebug = new AiDebugPanel(() => ({ phase: gameFlow.getCurrentPhase() ?? "BOOT", drawings: canvasSystem?.getDrawings().map((drawing) => ({ drawing_id: drawing.drawing_id, revision: drawing.revision })) ?? [], events: eventRecorder.getEvents().map((event) => `${event.event_id} ${event.type}`) }));
const aiStatus = document.createElement("p");
aiStatus.className = "status";
aiStatus.setAttribute("aria-live", "polite");
aiStatus.textContent = "AI 状态检查中……";
status.insertAdjacentElement("afterend", aiStatus);
let liveAiAvailable = false;
const drawingPlanClient = new DrawingPlanClient({ timeoutMs: 35000 });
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

function consumeAnalyzeResult(result: AnalyzeResult, generation: number, requestPhase: PhaseId, requestRevision: number, phaseInstance: number): void {
  const drawing = canvasSystem?.getDrawing(result.drawingId);
  if (generation !== analyzeGeneration || phaseStateMachine.getPhaseInstanceId() !== phaseInstance || result.phaseId !== requestPhase || result.revision !== requestRevision) {
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: gameFlow.getCurrentPhase() ?? "BOOT", drawing_id: result.drawingId, payload: { stale: true, request_id: result.requestId, revision: result.revision, reason: "request_generation_or_identity_changed" } });
    processNewEvents();
    return;
  }
  if (!drawing || gameFlow.getCurrentPhase() !== result.phaseId || drawing.revision !== result.revision || drawing.owner !== "player" || drawing.visibility !== "visible" || canvasSystem?.isDrawing() || characterController?.isBusy()) {
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: gameFlow.getCurrentPhase() ?? "BOOT", drawing_id: result.drawingId, payload: { stale: true, request_id: result.requestId, revision: result.revision, reason: "drawing_or_interaction_changed" } });
    processNewEvents();
    return;
  }
  if (result.drawingCandidates.length > 0) {
    const labels = result.drawingCandidates.slice(0, 2).map((candidate) => `「${candidate.label}」`).join("或");
    status.textContent = result.uncertainty === "high"
      ? `小家伙不太确定画的是什么，只觉得有点像${labels}，于是先安静地看看。`
      : `小家伙觉得这张画有点像${labels}，正在想怎么回应。`;
  }
  if (result.action && !characterController?.act(result.action)) {
    status.textContent = "小家伙暂时没能开始回应，你可以继续画。";
    return;
  }
  if (!result.drawingCandidates.length && result.action) {
    status.textContent = result.fallback ? "小家伙安静地看着这张画，等你继续。" : "小家伙正在观察这张画……";
    setCharacterVisualState("observing");
  } else if (!result.action) {
    const phase = gameFlow.getCurrentPhase();
    if (phase && ["IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT", "CO_CREATION", "PLAYER_MOMENT"].includes(phase)) {
      actOnDrawing(drawing, phase);
    }
  }
  processNewEvents();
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
    const currentPhase = gameFlow.getCurrentPhase();
    const currentDrawing = canvasSystem?.getDrawing(requestDrawingId);
    if (generation !== analyzeGeneration || phaseStateMachine.getPhaseInstanceId() !== requestPhaseInstance || !currentPhase || currentPhase !== requestPhase || !currentDrawing || currentDrawing.revision !== requestRevision || currentDrawing.owner !== "player" || currentDrawing.visibility !== "visible" || canvasSystem?.isDrawing() || characterController?.isBusy()) return;
    status.textContent = "分析暂不可用，你可以继续绘画。";
    if (["IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT", "CO_CREATION", "PLAYER_MOMENT"].includes(currentPhase)) actOnDrawing(currentDrawing, currentPhase);
    processNewEvents();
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
  onActionStarted: (action) => {
    if (action === "PUSH_DRAWING_TO_PLAYER" || action === "PICK_UP_DRAWING" || action === "PUT_DOWN_DRAWING") {
      audioCuePlayer.play("paper_move");
      characterPerformance.setScene("gift");
    } else if (action === "SIT_WITH_PLAYER" || action === "WAIT_FOR_PLAYER") {
      characterPerformance.setScene("wait");
    } else if (action === "INVITE_PLAYER") {
      characterPerformance.setScene("handoff");
      audioCuePlayer.play("character_pencil");
    } else if (action === "HESITATE") {
      characterPerformance.setScene("habit-erase");
      audioCuePlayer.play("erase");
    } else {
      characterPerformance.setScene("observe");
    }
    characterVisual.setState(action === "DRAW_ON_OWN_LAYER" || action === "IMITATE_STROKE" ? "trying" : "observing");
  },
  onCharacterDraw: (drawing, points, onProgress) => {
    audioCuePlayer.play("character_draw");
    return (canvasSystem?.drawCharacterResponse(drawing.drawing_id, points, onProgress) ?? Promise.resolve(false)).finally(() => audioCuePlayer.stop("character_draw"));
  },
  onActionFinished: () => {
    audioCuePlayer.stop("character_draw");
    if (gameFlow.getCurrentPhase() === "ENDING") characterPerformance.setScene("ending");
    else if (gameFlow.getCurrentPhase() === "CHARACTER_RECALL") characterPerformance.setScene("recall");
    else setCharacterVisualState("idle");
    window.setTimeout(() => {
      gameFlow.setInteractionState({ playerDrawing: canvasSystem?.isDrawing() ?? false, characterBusy: characterController?.isBusy() ?? false });
      processNewEvents();
      if (canvasSystem?.isDrawing() || characterController?.isBusy()) return;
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
  analyzeGeneration += 1;
  activePlanToken += 1;
  activeAnalyze?.abort();
  activeAnalyze = null;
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
  if (["MEET", "CHARACTER_HABIT", "IDENTITY", "GIFT_MISUNDERSTANDING", "PLAYER_MOMENT"].includes(phase)) playLocalPhaseAction(phase);
  updatePhaseStatus(phase);
}

function updatePhaseStatus(phase: PhaseId): void {
  const events = gameFlow.getEvents();
  const nextPhase = gameFlow.getNextPhase();
  phaseStatus.textContent = `${phase} · ${events.length} 件纸上记录`;
  advancePhaseButton.hidden = phase !== "ENDING";
  advancePhaseButton.disabled = phase === "DONE" || canvasSystem?.isDrawing() === true || characterController?.isBusy() === true;
  advancePhaseButton.textContent = "安静地结束体验";
  continueStoryButton.hidden = phase !== "FREE_PAUSE";
  continueStoryButton.disabled = phase !== "FREE_PAUSE" || canvasSystem?.isDrawing() === true || characterController?.isBusy() === true;
  declineCharacterButton.hidden = phase !== "CO_CREATION";
  declineCharacterButton.disabled = phase !== "CO_CREATION" || canvasSystem?.isDrawing() === true || characterController?.isBusy() === true;
  eventLog.textContent = events.slice(-8).map((event) => `${event.event_id} ${event.phase_id} ${event.type}${event.drawing_id ? ` ${event.drawing_id}` : ""}`).join("\n");
  if (!nextPhase && phase === "DONE") advancePhaseButton.disabled = true;
}

function playLocalPhaseAction(phase: PhaseId): void {
  const action: ActionIntent = {
    action: phase === "MEET" ? "LOOK_AT_POINTER" : phase === "IDENTITY" ? "INVITE_PLAYER" : phase === "GIFT_MISUNDERSTANDING" ? "PUSH_DRAWING_TO_PLAYER" : phase === "CHARACTER_HABIT" ? "HESITATE" : phase === "PLAYER_MOMENT" ? "SIT_WITH_PLAYER" : "HESITATE",
    target_drawing_id: null,
    target_point: { x: 0.5, y: 0.5 },
    duration_ms: 900,
    emotion: phase === "MEET" ? "curious" : "hesitant",
    interruptible: true,
  };
  if (phase === "GIFT_MISUNDERSTANDING") {
    void drawGiftAndOffer();
    return;
  }
  if (phase === "CHARACTER_HABIT") {
    void drawHabitDraft();
    return;
  }
  if (characterController?.act(action)) {
    const scene = phase === "IDENTITY" ? "offer" : phase === "MEET" ? "meet" : phase === "PLAYER_MOMENT" ? "reassure" : "observe";
    characterPerformance.setScene(scene);
    characterVisual.setState("observing");
    status.textContent = phase === "MEET" ? "小家伙朝你的方向看过来。" : phase === "IDENTITY" ? "小家伙把笔推到你面前，等你画下第一笔。" : getPhaseCopy(phase).prompt;
  }
}

async function drawGiftAndOffer(): Promise<void> {
  if (!canvasSystem || gameFlow.getCurrentPhase() !== "GIFT_MISUNDERSTANDING") return;
  const points = [
    { x: 0.49, y: 0.47, t: 0 }, { x: 0.54, y: 0.47, t: 90 }, { x: 0.54, y: 0.53, t: 180 },
    { x: 0.49, y: 0.53, t: 270 }, { x: 0.49, y: 0.47, t: 360 },
    { x: 0.47, y: 0.45, t: 450 }, { x: 0.56, y: 0.45, t: 540 },
  ];
  characterPerformance.setScene("draw");
  characterVisual.setState("trying");
  audioCuePlayer.play("character_draw");
  const drawing = await canvasSystem.drawCharacterPoints(points);
  audioCuePlayer.stop("character_draw");
  if (!drawing || gameFlow.getCurrentPhase() !== "GIFT_MISUNDERSTANDING") return;
  characterPerformance.setScene("gift");
  const targetX = Math.max(0.12, Math.min(0.86, drawing.bounds.x - 0.12));
  canvasSystem.moveDrawing(drawing.drawing_id, targetX - drawing.bounds.x, 0);
  audioCuePlayer.play("paper_move");
  const intent: ActionIntent = {
    action: "PUSH_DRAWING_TO_PLAYER", target_drawing_id: drawing.drawing_id,
    target_point: { x: targetX, y: drawing.bounds.y + drawing.bounds.h / 2 },
    duration_ms: 900, emotion: "happy", interruptible: true,
  };
  characterController?.act(intent);
  status.textContent = "小家伙画下一个小礼物，把它推到你这边。你可以回赠一幅画，也可以先看看。";
}

async function drawHabitDraft(): Promise<void> {
  if (!canvasSystem || gameFlow.getCurrentPhase() !== "CHARACTER_HABIT") return;
  const points = [
    { x: 0.59, y: 0.52, t: 0 }, { x: 0.62, y: 0.48, t: 100 }, { x: 0.66, y: 0.49, t: 200 },
    { x: 0.68, y: 0.53, t: 300 }, { x: 0.65, y: 0.56, t: 400 }, { x: 0.62, y: 0.55, t: 500 },
  ];
  characterPerformance.setScene("draw");
  characterVisual.setState("trying");
  audioCuePlayer.play("character_draw");
  const drawing = await canvasSystem.drawCharacterPoints(points);
  audioCuePlayer.stop("character_draw");
  if (!drawing || gameFlow.getCurrentPhase() !== "CHARACTER_HABIT") return;
  characterPerformance.setScene("habit-erase");
  characterVisual.setState("observing");
  audioCuePlayer.play("erase");
  const intent: ActionIntent = {
    action: "HESITATE", target_drawing_id: drawing.drawing_id, target_point: null,
    duration_ms: 900, emotion: "hesitant", interruptible: true,
  };
  characterController?.act(intent);
  status.textContent = "小家伙停在這幅不太滿意的草稿旁，橡皮擦已拿在手裡。你可以留下它、補一筆，或讓它自己決定。";
}

function actOnDrawing(drawing: DrawingObject, phase: PhaseId): void {
  if (phase !== "IDENTITY" && phase !== "GIFT_MISUNDERSTANDING" && phase !== "CO_CREATION" && phase !== "FREE_PAUSE") return;
  const action: ActionIntent = {
    action: "TRY_USE_DRAWING", target_drawing_id: drawing.drawing_id,
    target_point: { x: drawing.bounds.x + drawing.bounds.w / 2, y: drawing.bounds.y + drawing.bounds.h / 2 },
    duration_ms: 1100, emotion: "curious", interruptible: true,
  };
  if (characterController?.act(action)) {
    status.textContent = phase === "CO_CREATION" ? "小家伙在你旁边留下了自己的线条。" : "小家伙停下来观察你的线条。";
    setCharacterVisualState("observing");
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

async function createCharacterDrawingFromMemory(memory: import("./shared/contracts.js").Memory, sourceDrawingId = memory.drawing_id, useOfflineFixture = true): Promise<void> {
  const phase = gameFlow.getCurrentPhase();
  if (!phase || !canvasSystem || canvasSystem.isDrawing() || characterController?.isBusy()) return;
  const token = ++activePlanToken;
  const canvasRevision = canvasSystem.getCanvasRevision();
  const evidenceEventIds = sourceDrawingId === memory.drawing_id ? [...memory.evidence_event_ids] : [eventRecorder.getEvents().find((event) => event.type === "PLAYER_SUBMITTED_DRAWING" && event.drawing_id === sourceDrawingId)?.event_id ?? ""].filter(Boolean);
  let createdDrawingId: string | null = null;
  let createdStrokeCount = 0;
  const identity: CharacterDrawingPlanIdentity = {
    request_id: `drawing-plan-${nextPlanRequest++}`,
    session_id: `run-${sessionNumber}`,
    phase_id: phase,
    canvas_revision: canvasRevision,
    memory_id: memory.memory_id,
  };
  if (evidenceEventIds.length === 0) {
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: phase, drawing_id: sourceDrawingId, payload: { reason: "missing_submitted_drawing_evidence" } });
    status.textContent = "小家伙暂时没法确认这张画，先停了下来。";
    return;
  }
  const responseMemory = { ...memory, drawing_id: sourceDrawingId, evidence_event_ids: evidenceEventIds.slice(-12) };
  const responseIdentity: CharacterDrawingPlanIdentity = identity;
  const drawingStrokes = canvasSystem.getAllStrokes().filter((stroke) => stroke.group_id === sourceDrawingId && stroke.owner === "player" && stroke.visibility === "visible");
  const strokeSummary = drawingStrokes.length ? drawingStrokes.map((stroke) => `${stroke.owner}:${stroke.points.length}点(${stroke.points.slice(0, 12).map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(";")})`).join(" | ") : "A new player drawing was just submitted; invent a multi-part response that visibly relates to its image.";
  const canvasImageBase64 = canvasSystem.exportPng(640).split(",")[1] ?? "";
  let plan = OFFLINE_PLAN_FIXTURES.normal(responseIdentity, responseMemory);
  try {
    if (!useOfflineFixture || liveAiAvailable) {
      plan = await drawingPlanClient.create({ request_id: identity.request_id, session_id: identity.session_id, phase_id: identity.phase_id, canvas_revision: identity.canvas_revision, memory_id: identity.memory_id, memory: responseMemory, canvasImageBase64, strokeSummary });
    }
  } catch (error) {
    if (token !== activePlanToken || gameFlow.getCurrentPhase() !== phase || canvasSystem.isDrawing()) return;
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: phase, drawing_id: memory.drawing_id, payload: { request_id: identity.request_id, reason: error instanceof Error ? error.message : "live_plan_failed", source: "live_drawing_plan" } });
        status.textContent = `Live 绘画计划失败：${error instanceof Error ? error.message : "未知错误"}。检查后端连接后可重试。`;
    setCharacterVisualState("observing");
    return;
  }
  const validation = validateCharacterDrawingPlan(plan, responseIdentity, responseMemory);
  if (!validation.ok) {
    eventRecorder.record({ type: "AI_RESPONSE_DROPPED", phase_id: phase, drawing_id: memory.drawing_id, payload: { request_id: identity.request_id, reason: validation.reason } });
    status.textContent = "绘画计划未通过本地校验，小家伙先停下了。";
    return;
  }
  plan = validation.plan;
  const isCurrent = (): boolean => {
    const currentDrawings = canvasSystem?.getDrawings() ?? [];
    const currentEvidenceValid = evidenceEventIds.every((id) => eventRecorder.getEvents().some((event) => event.event_id === id && (event.type !== "PLAYER_SUBMITTED_DRAWING" || event.drawing_id === sourceDrawingId)));
    const expectedRevision = identity.canvas_revision + createdStrokeCount;
    return token === activePlanToken && gameFlow.getCurrentPhase() === phase && !canvasSystem?.isDrawing() && canvasSystem?.getCanvasRevision() === expectedRevision && currentDrawings.some((drawing) => drawing.drawing_id === sourceDrawingId && drawing.visibility === "visible") && (!createdDrawingId || currentDrawings.some((drawing) => drawing.drawing_id === createdDrawingId && drawing.visibility === "visible")) && currentEvidenceValid;
  };
  setCharacterVisualState("trying");
  status.textContent = sourceDrawingId === memory.drawing_id ? "小家伙停下来回想刚才那段相处，准备留下一幅自己的画……" : "小家伙看着你的画，正在想怎么画出一个真正的回应……";
  if (plan.performance.pause_ms > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, plan.performance.pause_ms));
  if (!isCurrent()) return;
  audioCuePlayer.play("character_draw");
  let drawingId: string | null = null;
  for (const [index, stroke] of plan.strokes.entries()) {
    if (!isCurrent()) break;
    const points = stroke.points.map((point) => ({ ...point }));
    if (drawingId) {
      const completed = await canvasSystem.drawCharacterPlanOnDrawing(drawingId, points, stroke.style, stroke.width, isCurrent, (progress) => { status.textContent = `小家伙正慢慢画自己的回应（${Math.round(progress * 100)}%）……`; });
      if (!completed) break;
      createdStrokeCount += 1;
    } else {
      const result = await canvasSystem.drawCharacterPlanStroke(points, stroke.style, stroke.width, isCurrent, (progress) => { status.textContent = `小家伙正慢慢画自己的回应（${Math.round(progress * 100)}%）……`; });
      if (!result) break;
      drawingId = result.drawingId;
      createdDrawingId = result.drawingId;
      createdStrokeCount += 1;
      if (!result.completed) break;
    }
    if (index < plan.strokes.length - 1) await new Promise<void>((resolve) => window.setTimeout(resolve, 180));
  }
  audioCuePlayer.stop("character_draw");
  if (!isCurrent() || !drawingId || !canvasSystem.getDrawing(drawingId)) return;
  const evidenceStillValid = plan.evidence_event_ids.every((id) => eventRecorder.getEvents().some((event) => event.event_id === id)) && evidenceEventIds.every((id) => eventRecorder.getEvents().some((event) => event.event_id === id && (event.type !== "PLAYER_SUBMITTED_DRAWING" || event.drawing_id === sourceDrawingId)));
  if (!evidenceStillValid) return;
  const responseSource = !useOfflineFixture || liveAiAvailable ? "live_ai" : "offline_fixture";
  eventRecorder.record({ type: "CHARACTER_USED_DRAWING", phase_id: phase, drawing_id: sourceDrawingId, payload: { memory_id: memory.memory_id, evidence_event_ids: [...plan.evidence_event_ids], plan_request_id: plan.request_id, source: responseSource } });
  eventRecorder.record({ type: "CHARACTER_GAVE_DRAWING", phase_id: phase, drawing_id: drawingId, payload: { memory_id: memory.memory_id, response_to_drawing_id: sourceDrawingId, plan_request_id: plan.request_id } });
  eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: phase, drawing_id: drawingId, payload: { invitation: "keep_modify_or_leave", memory_id: memory.memory_id } });
  status.textContent = "小家伙把刚画的回应轻轻留在纸上。你可以接受、移动、补画、撤销，也可以先放着。";
  setCharacterVisualState("idle");
  processNewEvents();
}

function respondToSubmittedDrawing(drawing: DrawingObject, phase: PhaseId): Promise<void> {
  if (!canvasSystem || drawing.owner !== "player" || drawing.visibility !== "visible" || canvasSystem.isDrawing() || characterController?.isBusy()) return Promise.resolve();
  const evidence = eventRecorder.getEvents().filter((event) => event.drawing_id === drawing.drawing_id && event.actor === "player");
  const eventId = evidence.find((event) => event.type === "PLAYER_SUBMITTED_DRAWING")?.event_id ?? evidence[0]?.event_id;
  if (!eventId) return Promise.resolve();
  const memory: import("./shared/contracts.js").Memory = {
    v: 1, memory_id: `m-live-${eventId}`, drawing_id: drawing.drawing_id, phase_origin: phase,
    character_interpretation: "小家伙看见了你刚画下的图形。", character_action: "PLAYER_SUBMITTED_DRAWING",
    player_response: "玩家刚刚提交了这张画。", outcome: "小家伙正在尝试画出与这张画有关的回应。",
    evidence_event_ids: [eventId], candidate_for_recall: false, score: 0, recalled: false,
  };
  return createCharacterDrawingFromMemory(memory, drawing.drawing_id, false);
}

function recallMemory(): void {
  const drawings = canvasSystem?.getDrawings() ?? [];
  const memories = memoryBuilder.build(drawings, canvasSystem?.getAllStrokes() ?? [], eventRecorder.getEvents(), recalledMemoryIds);
  const memory = memorySelector.select(memories.filter((item) => !item.recalled), eventRecorder.getEvents());
  if (!memory) {
    status.textContent = "这次还没有一段可回想的共同经历。你可以继续画，和小家伙再相处一会儿。";
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CHARACTER_RECALL", payload: { invitation: "sit_together" } });
    sitTogether();
    canvasSystem?.refreshFacts();
    return;
  }
  recalledMemoryIds.add(memory.memory_id);
  void createCharacterDrawingFromMemory(memory);
}

canvasSystem = new CanvasSystem({
  canvas, status, undoButton, finishDrawingButton, eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  onCharacterStrokeAdded: () => { processNewEvents(); canvasSystem?.refreshFacts(); },
  onPlayerStartedDrawing: () => {
    gameFlow.setInteractionState({ playerDrawing: true, characterBusy: characterController?.isBusy() ?? false });
    window.clearTimeout(quietTimer);
    analyzeGeneration += 1;
    activePlanToken += 1;
    activeAnalyze?.abort();
    activeAnalyze = null;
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
    audioCuePlayer.stop("drawing_start");
    gameFlow.setInteractionState({ playerDrawing: false, characterBusy: characterController?.isBusy() ?? false });
    const phase = gameFlow.getCurrentPhase();
    if (!phase) return;
    audioCuePlayer.play("character_notice");
    const events = eventRecorder.getEvents();
    const last = events[events.length - 1];
    audioCuePlayer.stop("drawing_start");
    if (last?.type === "PLAYER_SUBMITTED_DRAWING" && ["IDENTITY", "GIFT_MISUNDERSTANDING", "CO_CREATION", "FREE_PAUSE"].includes(phase)) {
      window.clearTimeout(quietTimer);
      analyzeDrawing(drawing);
      if (liveAiAvailable) void respondToSubmittedDrawing(drawing, phase);
      else actOnDrawing(drawing, phase);
    } else if (!characterController?.isBusy()) {
      if (phase === "IDENTITY" && events.some(e => e.phase_id === phase && e.type === "CHARACTER_ACTION_RESOLVED" && e.payload.action === "INVITE_PLAYER" && e.payload.result === "completed")) scheduleCompanionship();
      else if (["MEET", "IDENTITY", "CHARACTER_HABIT", "PLAYER_MOMENT"].includes(phase)) playLocalPhaseAction(phase);
      else if (phase === "CHARACTER_RECALL") sitTogether();
    }
    processNewEvents();
  },
  onFactsChanged: (drawings, strokes, events) => {
    const memories = memoryBuilder.build(drawings, strokes, events, recalledMemoryIds);
    const selected = memorySelector.select(memories.filter((memory) => !memory.recalled), events);
    memoryStatus.textContent = selected ? `${memories.length} 条纸上记忆` : "这张纸还在等第一段共同记忆。";
    updatePhaseStatus(gameFlow.getCurrentPhase() ?? "BOOT");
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
restoreButton.addEventListener("click", () => { status.textContent = canvasSystem?.restoreLastHiddenStroke() ? "刚才隐藏的一笔回到纸上了。" : "现在没有可以恢复的笔迹。"; });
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
