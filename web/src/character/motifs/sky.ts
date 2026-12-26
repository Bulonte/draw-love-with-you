import type { MotifDef } from "./types.js";
import { BG, GS, VARIANTS_2, VARIANTS_3, circle, stroke } from "./helpers.js";

export const SKY_MOTIFS: readonly MotifDef[] = [
  {
    id: "smoke",
    category: "weather",
    size: { w: 0.16, h: 0.22 },
    anchor: "bottom-center",
    relations: ["above", "right"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.3, 0.95], [0.22, 0.8], [0.34, 0.65], [0.24, 0.5], [0.36, 0.35], [0.26, 0.2], [0.34, 0.05]]),
      stroke(2, 0.005, BG, [[0.65, 0.95], [0.57, 0.8], [0.69, 0.65], [0.59, 0.5], [0.71, 0.35], [0.61, 0.2], [0.69, 0.05]]),
    ],
  },
  {
    id: "cloud",
    category: "sky",
    size: { w: 0.28, h: 0.16 },
    anchor: "bottom-center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.15, 0.6], [0.12, 0.45], [0.22, 0.34], [0.34, 0.32], [0.4, 0.18], [0.56, 0.14], [0.7, 0.22], [0.78, 0.34], [0.88, 0.42], [0.88, 0.58], [0.76, 0.66], [0.6, 0.7], [0.42, 0.68], [0.26, 0.68], [0.15, 0.6]]),
    ],
  },
  {
    id: "sun",
    category: "sky",
    size: { w: 0.24, h: 0.24 },
    anchor: "center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_3,
    strokes: [
      stroke(1, 0.005, BG, circle(0.5, 0.5, 0.26, 0.26)),
      stroke(2, 0.0045, GS, [[0.5, 0.06], [0.5, 0.14], [0.5, 0.86], [0.5, 0.94]]),
      stroke(3, 0.0045, GS, [[0.06, 0.5], [0.14, 0.5], [0.86, 0.5], [0.94, 0.5]]),
      stroke(4, 0.0045, GS, [[0.16, 0.16], [0.22, 0.22], [0.78, 0.78], [0.84, 0.84]]),
      stroke(5, 0.0045, GS, [[0.84, 0.16], [0.78, 0.22], [0.22, 0.78], [0.16, 0.84]]),
    ],
  },
  {
    id: "moon",
    category: "sky",
    size: { w: 0.2, h: 0.24 },
    anchor: "center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.66, 0.1], [0.46, 0.18], [0.32, 0.34], [0.3, 0.52], [0.4, 0.7], [0.58, 0.8], [0.74, 0.76], [0.58, 0.68], [0.48, 0.54], [0.48, 0.36], [0.58, 0.2], [0.66, 0.1]]),
    ],
  },
  {
    id: "star",
    category: "sky",
    size: { w: 0.18, h: 0.18 },
    anchor: "center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_3,
    strokes: [
      stroke(1, 0.005, BG, [[0.5, 0.08], [0.606, 0.354], [0.899, 0.37], [0.671, 0.556], [0.747, 0.84], [0.5, 0.68], [0.253, 0.84], [0.329, 0.556], [0.101, 0.37], [0.394, 0.354], [0.5, 0.08]]),
    ],
  },
  {
    id: "rain",
    category: "weather",
    size: { w: 0.22, h: 0.18 },
    anchor: "top-center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.0045, BG, [[0.25, 0.12], [0.2, 0.44]]),
      stroke(2, 0.0045, BG, [[0.5, 0.06], [0.45, 0.4]]),
      stroke(3, 0.0045, BG, [[0.75, 0.14], [0.7, 0.48]]),
    ],
  },
];
