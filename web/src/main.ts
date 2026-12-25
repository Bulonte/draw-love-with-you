import { CanvasSystem } from "./canvas/index.js";
import { EventRecorder } from "./memory/index.js";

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

new CanvasSystem({
  canvas,
  status,
  ownerSelect,
  undoButton,
  finishDrawingButton,
  eventRecorder: new EventRecorder(),
});
