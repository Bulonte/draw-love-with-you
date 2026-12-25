/** Canvas-specific geometry and interaction configuration; normalized coordinates only. */

export interface CanvasConfig {
  readonly minSampleDistancePx: number;
  readonly handleHalfSizeNormalized: number;
  readonly hitPaddingNormalized: number;
  readonly minPinchSpanPx: number;
  readonly movementThresholdPx: number;
  readonly scaleEpsilon: number;
  readonly maxScale: number;
  readonly minScale: number;
  readonly maxTransformOffset: number;
  readonly transformEventIntervalMs: number;
  readonly exportMaxEdgePx: number;
  readonly exportMinEdgePx: number;
}

export const CANVAS_CONFIG: CanvasConfig = {
  minSampleDistancePx: 2,
  handleHalfSizeNormalized: 0.018,
  hitPaddingNormalized: 0.03,
  minPinchSpanPx: 24,
  movementThresholdPx: 4,
  scaleEpsilon: 0.001,
  maxScale: 3,
  minScale: 0.25,
  maxTransformOffset: 1,
  transformEventIntervalMs: 120,
  exportMaxEdgePx: 1024,
  exportMinEdgePx: 1,
};
