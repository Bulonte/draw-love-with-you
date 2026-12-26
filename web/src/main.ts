import { CanvasSystem } from "./canvas/index.js";
import { CharacterController, CharacterVisual } from "./character/index.js";
import { GameFlow, PhaseStateMachine, createPhaseHandlers, getPhaseCopy } from "./game/index.js";
import { EventRecorder, MemoryBuilder, MemorySelector } from "./memory/index.js";
import type { ActionIntent, DrawingObject, PhaseId } from "./shared/contracts.js";
import { CHARACTER_ACTIONS } from "./shared/contracts.js";
import { AudioCuePlayer } from "./audio/index.js";
import { HttpAiClient, type AnalyzeResult } from "./ai/index.js";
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
let canvasSystem: CanvasSystem | null = null;
let characterController: CharacterController | null = null;
let characterVisualTimer: number | null = null;
const recalledMemoryIds = new Set<string>();
let sessionNumber = 1;
let activeAnalyze: AbortController | null = null;
let analyzeGeneration = 0;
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
  if (characterVisualTimer !== null) window.clearTimeout(characterVisualTimer);
  characterVisualTimer = null;
  new CharacterVisual(characterCanvas).setState(state);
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
  onCharacterDraw: (drawing, points, onProgress) => canvasSystem?.drawCharacterResponse(drawing.drawing_id, points, onProgress) ?? Promise.resolve(false),
  onActionFinished: () => {
    if (gameFlow.getCurrentPhase() !== "ENDING") setCharacterVisualState("idle");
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
  activeAnalyze?.abort();
  activeAnalyze = null;
  audioCuePlayer.play(phase === "ENDING" ? "ending" : "phase_enter");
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
    action: phase === "MEET" ? "LOOK_AT_POINTER" : phase === "IDENTITY" ? "INVITE_PLAYER" : phase === "GIFT_MISUNDERSTANDING" ? "HESITATE" : phase === "PLAYER_MOMENT" ? "SIT_WITH_PLAYER" : "HESITATE",
    target_drawing_id: null,
    target_point: { x: 0.5, y: 0.5 },
    duration_ms: 900,
    emotion: phase === "MEET" ? "curious" : "hesitant",
    interruptible: true,
  };
  if (characterController?.act(action)) {
    setCharacterVisualState("observing");
    status.textContent = phase === "MEET" ? "小家伙朝你的方向看过来。" : phase === "IDENTITY" ? "小家伙把笔推到你面前，等你画下第一笔。" : getPhaseCopy(phase).prompt;
  }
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
  status.textContent = "小家伙正在纸上留下一段未完成的形状……";
  void canvasSystem?.drawCharacterSeed().then((drawing) => {
    if (gameFlow.getCurrentPhase() !== "CO_CREATION") return;
    if (!drawing) {
      eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CO_CREATION", payload: { invitation: "continue_together", seed: "fallback_unavailable" } });
      status.textContent = "小家伙在纸上留下了一个想法，邀请你添上一笔，也可以只看看。";
    } else {
      status.textContent = "小家伙留下一段未完成的形状，邀请你接着画。";
    }
    processNewEvents();
  });
}

function recallMemory(): void {
  const drawings = canvasSystem?.getDrawings() ?? [];
  const memories = memoryBuilder.build(drawings, canvasSystem?.getAllStrokes() ?? [], eventRecorder.getEvents(), recalledMemoryIds);
  const memory = memorySelector.select(memories.filter((item) => !item.recalled), eventRecorder.getEvents());
  if (!memory) {
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CHARACTER_RECALL", payload: { invitation: "sit_together" } });
    sitTogether();
    canvasSystem?.refreshFacts();
    return;
  }
  recalledMemoryIds.add(memory.memory_id);
  status.textContent = `小家伙想起 ${memory.drawing_id}：${memory.outcome}`;
  setCharacterVisualState("observing");
  const intent: ActionIntent = { action: "LOOK_AT_DRAWING", target_drawing_id: memory.drawing_id, target_point: { x: 0.5, y: 0.5 }, duration_ms: 900, emotion: "curious", interruptible: true };
  characterController?.act(intent);
  eventRecorder.record({ type: "CHARACTER_USED_DRAWING", phase_id: "CHARACTER_RECALL", drawing_id: memory.drawing_id, payload: { memory_id: memory.memory_id } });
  processNewEvents();
  canvasSystem?.refreshFacts();
}

canvasSystem = new CanvasSystem({
  canvas, status, undoButton, finishDrawingButton, eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  onCharacterStrokeAdded: () => { processNewEvents(); canvasSystem?.refreshFacts(); },
  onPlayerStartedDrawing: () => {
    gameFlow.setInteractionState({ playerDrawing: true, characterBusy: characterController?.isBusy() ?? false });
    window.clearTimeout(quietTimer);
    analyzeGeneration += 1;
    activeAnalyze?.abort();
    activeAnalyze = null;
    audioCuePlayer.play("paper_touch");
    const interrupted = characterController?.isBusy() ?? false;
    characterController?.interrupt();
    if (interrupted) { status.textContent = "小家伙停下动作，让出纸面。"; setCharacterVisualState("interrupted"); }
  },
  onPlayerFinishedDrawing: (drawing) => {
    gameFlow.setInteractionState({ playerDrawing: false, characterBusy: characterController?.isBusy() ?? false });
    const phase = gameFlow.getCurrentPhase();
    if (!phase) return;
    audioCuePlayer.play("character_notice");
    const events = eventRecorder.getEvents();
    const last = events[events.length - 1];
    if (last?.type === "PLAYER_SUBMITTED_DRAWING" && ["IDENTITY", "GIFT_MISUNDERSTANDING", "CO_CREATION", "FREE_PAUSE"].includes(phase)) {
      window.clearTimeout(quietTimer);
      if (liveAiAvailable) analyzeDrawing(drawing);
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
