import { CanvasSystem } from "./canvas/index.js";
import { EventRecorder, MemoryBuilder, MemorySelector } from "./memory/index.js";

function requireElement<T extends HTMLElement>(id: string, ctor: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof ctor)) throw new Error(`#${id} element is missing`);
  return element;
}

const canvas = requireElement("paper", HTMLCanvasElement);
const status = requireElement("status", HTMLElement);
const ownerSelect = requireElement("owner", HTMLSelectElement);
const undoButton = requireElement("undo", HTMLButtonElement);
const finishDrawingButton = requireElement("finish-drawing", HTMLButtonElement);
const memoryStatus = requireElement("memory-status", HTMLElement);
const eventRecorder = new EventRecorder();
const memoryBuilder = new MemoryBuilder();
const memorySelector = new MemorySelector();

new CanvasSystem({
  canvas,
  status,
  ownerSelect,
  undoButton,
  finishDrawingButton,
  eventRecorder,
  onFactsChanged: (drawings, strokes, events) => {
    const memories = memoryBuilder.build(drawings, strokes, events);
    const selectedMemory = memorySelector.select(memories, events);
    memoryStatus.textContent = selectedMemory
      ? `当前有 ${memories.length} 条可回调素材，最近证据 ${selectedMemory.evidence_event_ids[selectedMemory.evidence_event_ids.length - 1]}.`
      : "暂无可回调记忆素材；当前还没有角色行为证据。";
  },
});
