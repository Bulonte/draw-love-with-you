import { CanvasSystem } from "./canvas/index.js";
import { CharacterController, CharacterVisual } from "./character/index.js";
import { GameFlow, PhaseStateMachine } from "./game/index.js";
import { EventRecorder, MemoryBuilder, MemorySelector } from "./memory/index.js";
import type { ActionIntent, PhaseId } from "./shared/contracts.js";
import { AudioCuePlayer } from "./audio/index.js";

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof ctor)) throw new Error(`#${id} element is missing`);
  return element;
}

const canvas = requireElement("paper", HTMLCanvasElement);
const characterCanvas = requireElement("character-layer", HTMLCanvasElement);
const characterVisual = new CharacterVisual(characterCanvas);
const status = requireElement("status", HTMLElement);
const ownerSelect = requireElement("owner", HTMLSelectElement);
const undoButton = requireElement("undo", HTMLButtonElement);
const restoreButton = requireElement("restore", HTMLButtonElement);
const moveLeftButton = requireElement("move-left", HTMLButtonElement);
const moveRightButton = requireElement("move-right", HTMLButtonElement);
const scaleUpButton = requireElement("scale-up", HTMLButtonElement);
const scaleDownButton = requireElement("scale-down", HTMLButtonElement);
const finishDrawingButton = requireElement("finish-drawing", HTMLButtonElement);
const exportPngButton = requireElement("export-png", HTMLButtonElement);
const exportEventsButton = requireElement("export-events", HTMLButtonElement);
const memoryStatus = requireElement("memory-status", HTMLElement);
const phaseStatus = requireElement("phase-status", HTMLElement);
const eventLog = requireElement("event-log", HTMLPreElement);
const advancePhaseButton = requireElement("advance-phase", HTMLButtonElement);
const eventRecorder = new EventRecorder();
const memoryBuilder = new MemoryBuilder();
const memorySelector = new MemorySelector();
const audioCuePlayer = new AudioCuePlayer();
const phaseStateMachine = new PhaseStateMachine();
let canvasSystem: CanvasSystem | null = null;
let characterController: CharacterController | null = null;
let characterVisualTimer: number | null = null;
let recalledDrawingId: string | null = null;

function setCharacterVisualState(state: "idle" | "observing" | "trying" | "interrupted"): void {
  if (characterVisualTimer !== null) window.clearTimeout(characterVisualTimer);
  characterVisualTimer = null;
  characterVisual.setState(state);
}

function scheduleCharacterVisualIdle(delayMs: number): void {
  if (characterVisualTimer !== null) window.clearTimeout(characterVisualTimer);
  characterVisualTimer = window.setTimeout(() => {
    characterVisualTimer = null;
    characterVisual.setState("idle");
  }, delayMs);
}

const gameFlow = new GameFlow({
  phaseStateMachine,
  eventRecorder,
  onPhaseChanged: updatePhaseStatus,
});

characterVisual.setState("idle");
characterController = new CharacterController({
  eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  getDrawings: () => canvasSystem ? canvasSystem.getDrawings() : [],
  onStatus: (message) => {
    status.textContent = message;
    window.setTimeout(() => canvasSystem?.refreshFacts(), 0);
  },
  onCharacterDraw: (drawing, points, onProgress) => {
    setCharacterVisualState("trying");
    return canvasSystem?.drawCharacterResponse(drawing.drawing_id, points, onProgress) ?? Promise.resolve(false);
  },
  onActionFinished: () => setCharacterVisualState("idle"),
});

function updatePhaseStatus(phase: PhaseId): void {
  audioCuePlayer.play(phase === "ENDING" ? "ending" : "phase_enter");
  if (phase === "ENDING") {
    status.textContent = recalledDrawingId
      ? `纸面安静下来。小家伙把 ${recalledDrawingId} 留在了最后的画面里，你可以继续补画或导出作品。`
      : "纸面安静下来。你可以继续画、保持沉默，或导出这次真实发生的作品。";
  }
  const nextPhase = gameFlow.getNextPhase();
  const events = gameFlow.getEvents();
  phaseStatus.textContent = `当前阶段：${phase}；下一阶段：${nextPhase ?? "无"}；已记录事件：${events.length}。`;
  advancePhaseButton.disabled = !gameFlow.canAdvance();
  eventLog.textContent = events.slice(-8).map((event) =>
    `${event.event_id} ${event.phase_id} ${event.type}${event.drawing_id ? ` ${event.drawing_id}` : ""}`,
  ).join("\n");
}

gameFlow.start();
advancePhaseButton.addEventListener("click", () => {
  if (canvasSystem?.isDrawing()) {
    status.textContent = "请先抬起指针，再继续到下一阶段。";
    return;
  }
  characterController?.interrupt();
  setCharacterVisualState("idle");
  gameFlow.advance("manual_test_advance");
});

function downloadFile(name: string, content: string, mimeType: string): void {
  const anchor = document.createElement("a");
  anchor.href = content.startsWith("data:") ? content : URL.createObjectURL(new Blob([content], { type: mimeType }));
  anchor.download = name;
  anchor.click();
  if (!content.startsWith("data:")) URL.revokeObjectURL(anchor.href);
}

canvasSystem = new CanvasSystem({
  canvas,
  status,
  ownerSelect,
  undoButton,
  finishDrawingButton,
  eventRecorder,
  getCurrentPhase: () => gameFlow.getCurrentPhase() ?? "BOOT",
  onCharacterStrokeAdded: () => window.setTimeout(() => canvasSystem?.refreshFacts(), 0),
  onPlayerStartedDrawing: () => {
    audioCuePlayer.play("paper_touch");
    const interrupted = characterController?.isBusy() ?? false;
    characterController?.interrupt();
    if (interrupted) {
      characterController?.interrupt();
      status.textContent = "小家伙的动作被你的落笔打断了。";
      setCharacterVisualState("interrupted");
      scheduleCharacterVisualIdle(650);
    }
  },
  onPlayerFinishedDrawing: (drawing) => {
    const phase = gameFlow.getCurrentPhase();
    if (!["IDENTITY", "GIFT_MISUNDERSTANDING", "CHARACTER_HABIT", "CO_CREATION", "PLAYER_MOMENT"].includes(phase ?? "")) return;
    audioCuePlayer.play("character_notice");
    const intent: ActionIntent = {

      action: "TRY_USE_DRAWING",
      target_drawing_id: drawing.drawing_id,
      target_point: { x: drawing.bounds.x + drawing.bounds.w / 2, y: drawing.bounds.y + drawing.bounds.h / 2 },
      duration_ms: 1200,
      emotion: "curious",
      interruptible: true,
    };
    if (characterController?.act(intent)) {
      status.textContent = "小家伙正在观察这张画……";
      characterVisual.setState("observing");
    }
  },
  onFactsChanged: (drawings, strokes, events) => {
    const memories = memoryBuilder.build(drawings, strokes, events);
    const selectedMemory = memorySelector.select(memories, events);
    const phase = gameFlow.getCurrentPhase();
    if (phase === "CHARACTER_RECALL" && selectedMemory && recalledDrawingId !== selectedMemory.drawing_id) {
      recalledDrawingId = selectedMemory.drawing_id;
      status.textContent = `小家伙想起了 ${selectedMemory.drawing_id}：${selectedMemory.outcome}`;
      characterVisual.setState("observing");
      void characterController?.act({
        action: "LOOK_AT_DRAWING",
        target_drawing_id: selectedMemory.drawing_id,
        target_point: { x: 0.5, y: 0.5 },
        duration_ms: 900,
        emotion: "curious",
        interruptible: true,
      });
      eventRecorder.record({
        type: "CHARACTER_USED_DRAWING",
        phase_id: phase,
        drawing_id: selectedMemory.drawing_id,
        payload: { memory_id: selectedMemory.memory_id },
      });
    }
    memoryStatus.textContent = selectedMemory
      ? `当前有 ${memories.length} 条可回调素材：${selectedMemory.character_interpretation}`
      : "暂无可回调记忆素材；当前还没有角色行为证据。";
    if (phase) updatePhaseStatus(phase);
  },
});

restoreButton.addEventListener("click", () => {
  status.textContent = canvasSystem?.restoreLastHiddenStroke() ? "已恢复最近一笔。" : "没有可恢复的玩家笔迹。";
});

function selectedDrawingId(): string | null {
  return canvasSystem?.getDrawings().find((drawing) => drawing.owner === "player" && drawing.visibility === "visible")?.drawing_id ?? null;
}

moveLeftButton.addEventListener("click", () => {
  const drawingId = selectedDrawingId();
  status.textContent = drawingId && canvasSystem?.moveDrawing(drawingId, -0.03, 0) ? "画作已左移。" : "没有可移动的玩家画作。";
});
moveRightButton.addEventListener("click", () => {
  const drawingId = selectedDrawingId();
  status.textContent = drawingId && canvasSystem?.moveDrawing(drawingId, 0.03, 0) ? "画作已右移。" : "没有可移动的玩家画作。";
});
scaleUpButton.addEventListener("click", () => {
  const drawingId = selectedDrawingId();
  status.textContent = drawingId && canvasSystem?.scaleDrawing(drawingId, 1.1) ? "画作已放大。" : "没有可缩放的玩家画作。";
});
scaleDownButton.addEventListener("click", () => {
  const drawingId = selectedDrawingId();
  status.textContent = drawingId && canvasSystem?.scaleDrawing(drawingId, 0.9) ? "画作已缩小。" : "没有可缩放的玩家画作。";
});
exportPngButton.addEventListener("click", () => {
  if (canvasSystem) downloadFile("drawing.png", canvasSystem.exportPng(), "image/png");
});
exportEventsButton.addEventListener("click", () => {
  if (canvasSystem) downloadFile("events.jsonl", canvasSystem.exportJsonl(), "application/jsonl");
});
