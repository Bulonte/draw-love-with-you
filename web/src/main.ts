import { CanvasSystem } from "./canvas/index.js";
import { CharacterController, CharacterVisual } from "./character/index.js";
import { GameFlow, PhaseStateMachine, createPhaseHandlers, getPhaseCopy, TimedPhaseHandler } from "./game/index.js";
import { EventRecorder, MemoryBuilder, MemorySelector } from "./memory/index.js";
import type { ActionIntent, DrawingObject, PhaseId } from "./shared/contracts.js";
import { AudioCuePlayer } from "./audio/index.js";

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
const eventRecorder = new EventRecorder();
const memoryBuilder = new MemoryBuilder();
const memorySelector = new MemorySelector();
const audioCuePlayer = new AudioCuePlayer();
let canvasSystem: CanvasSystem | null = null;
let characterController: CharacterController | null = null;
let characterVisualTimer: number | null = null;
const recalledMemoryIds = new Set<string>();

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
  onActionFinished: () => { if (gameFlow.getCurrentPhase() !== "ENDING") setCharacterVisualState("idle"); },
});

function renderPhase(phase: PhaseId): void {
  audioCuePlayer.play(phase === "ENDING" ? "ending" : "phase_enter");
  const copy = getPhaseCopy(phase);
  phaseTitle.textContent = copy.title;
  phasePrompt.textContent = copy.prompt;
  status.textContent = phase === "ENDING" ? "可以继续补画、导出作品，或不做任何事。" : phase === "DONE" ? "谢谢你把这段相遇留在纸上。你可以导出这张画和事件记录。" : copy.prompt;
  characterController?.interrupt();
  if (phase === "CHARACTER_RECALL") recallMemory();
  if (phase === "CO_CREATION") invitePlayerToDraw();
  updatePhaseStatus(phase);
}

function updatePhaseStatus(phase: PhaseId): void {
  const events = gameFlow.getEvents();
  const nextPhase = gameFlow.getNextPhase();
  phaseStatus.textContent = `${phase} · ${events.length} 件纸上记录`;
  advancePhaseButton.disabled = !gameFlow.canAdvance();
  advancePhaseButton.textContent = phase === "ENDING" ? "安静地结束" : phase === "DONE" ? "已结束" : "继续相遇";
  eventLog.textContent = events.slice(-8).map((event) => `${event.event_id} ${event.phase_id} ${event.type}${event.drawing_id ? ` ${event.drawing_id}` : ""}`).join("\n");
  if (!nextPhase && phase === "DONE") advancePhaseButton.disabled = true;
}

function actOnDrawing(drawing: DrawingObject, phase: PhaseId): void {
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
  const drawing = canvasSystem?.getDrawings().find((item) => item.owner === "character" && item.visibility === "visible");
  if (!drawing) {
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CO_CREATION", payload: { invitation: "add_a_line" } });
    status.textContent = "小家伙在纸上留了一个邀请：你可以添一笔，也可以只看看。";
    return;
  }
  eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CO_CREATION", drawing_id: drawing.drawing_id, payload: { invitation: "continue_together" } });
  status.textContent = "小家伙把笔放在一旁，邀请你接着画。";
  canvasSystem?.refreshFacts();
}

function recallMemory(): void {
  const drawings = canvasSystem?.getDrawings() ?? [];
  const memories = memoryBuilder.build(drawings, canvasSystem?.getAllStrokes() ?? [], eventRecorder.getEvents(), recalledMemoryIds);
  const memory = memorySelector.select(memories.filter((item) => !item.recalled), eventRecorder.getEvents());
  if (!memory) {
    eventRecorder.record({ type: "CHARACTER_INVITED_PLAYER", phase_id: "CHARACTER_RECALL", payload: { invitation: "sit_together" } });
    status.textContent = "小家伙找不到需要回看的画面，于是安静地陪着你。";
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
    audioCuePlayer.play("paper_touch");
    const interrupted = characterController?.isBusy() ?? false;
    characterController?.interrupt();
    if (interrupted) { status.textContent = "小家伙停下动作，让出纸面。"; setCharacterVisualState("interrupted"); }
  },
  onPlayerFinishedDrawing: (drawing) => {
    const phase = gameFlow.getCurrentPhase();
    if (!phase) return;
    audioCuePlayer.play("character_notice");
    if (["IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT", "CO_CREATION", "PLAYER_MOMENT"].includes(phase)) actOnDrawing(drawing, phase);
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
  for (const event of events.slice(processedEventCount)) gameFlow.handleEvent(event);
  processedEventCount = events.length;
}

undoButton.addEventListener("click", () => { canvasSystem?.undoLastStroke(); });
restoreButton.addEventListener("click", () => { status.textContent = canvasSystem?.restoreLastHiddenStroke() ? "刚才隐藏的一笔回到纸上了。" : "现在没有可以恢复的笔迹。"; });
finishDrawingButton.addEventListener("click", () => {
  const drawing = canvasSystem?.finishCurrentDrawing();
  if (!drawing) status.textContent = "先在纸上画一笔，再提交这张画。";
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
advancePhaseButton.addEventListener("click", () => {
  if (canvasSystem?.isDrawing()) { status.textContent = "请先抬起手指或鼠标，再继续。"; return; }
  const currentPhase = gameFlow.getCurrentPhase();
  const handler = currentPhase ? handlers[currentPhase] : undefined;
  if (handler instanceof TimedPhaseHandler) {
    handler.requestCompletion(currentPhase === "ENDING" ? "quiet_ending" : "player_chose_to_continue");
    const completion = handler.consumeCompletion();
    if (completion) {
      characterController?.interrupt();
      gameFlow.advance(completion.reason);
    }
  }
});

gameFlow.start();
renderPhase(gameFlow.getCurrentPhase() ?? "BOOT");
