export { CanvasSystem } from "./CanvasSystem.js";
export type { CanvasSystemOptions } from "./CanvasSystem.js";
export { CanvasRenderer } from "./CanvasRenderer.js";
export { DrawingStore } from "./DrawingStore.js";
export type { NewStrokeInput } from "./DrawingStore.js";
export { CANVAS_CONFIG } from "./CanvasConfig.js";
export type { CanvasConfig } from "./CanvasConfig.js";
export { CanvasInteraction } from "./CanvasInteraction.js";
export type { CanvasInteractionMode, CanvasInteractionState, HitTestResult, SelectionHandleId, TransformValue } from "./CanvasInteraction.js";
export {
  clampScale,
  clampTransformOffset,
  findDrawingAtPoint,
  getDrawingBounds,
  getSelectionBounds,
  getSelectionHandles,
  hitTestHandle,
  hitTestStrokes,
  scaleAroundPivot,
  scaleToHandle,
  transformedPoint,
} from "./DrawingGeometry.js";
export type { DrawingBounds, SelectionHandle } from "./DrawingGeometry.js";
