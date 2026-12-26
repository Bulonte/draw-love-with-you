import type { MotifDef } from "./types.js";
import { BG, GS, VARIANTS_2, VARIANTS_3, circle, stroke } from "./helpers.js";

export const ANIMAL_MOTIFS: readonly MotifDef[] = [
  {
    id: "cat",
    category: "animal",
    size: { w: 0.2, h: 0.24 },
    anchor: "bottom-center",
    relations: ["left", "right", "below", "above"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.24, 0.16], [0.22, 0.34], [0.34, 0.26]]),
      stroke(2, 0.005, BG, [[0.76, 0.16], [0.78, 0.34], [0.66, 0.26]]),
      stroke(3, 0.005, BG, circle(0.5, 0.4, 0.28, 0.24, 14)),
      stroke(4, 0.0045, GS, [[0.4, 0.38], [0.42, 0.4], [0.44, 0.38]]),
      stroke(5, 0.0045, GS, [[0.56, 0.38], [0.58, 0.4], [0.6, 0.38]]),
      stroke(6, 0.0045, GS, [[0.46, 0.5], [0.5, 0.54], [0.54, 0.5]]),
      stroke(7, 0.005, BG, [[0.28, 0.62], [0.3, 0.86], [0.5, 0.94], [0.7, 0.86], [0.72, 0.62]]),
      stroke(8, 0.005, BG, [[0.7, 0.86], [0.86, 0.72], [0.9, 0.56]]),
      stroke(9, 0.004, GS, [[0.34, 0.5], [0.14, 0.46]]),
      stroke(10, 0.004, GS, [[0.34, 0.54], [0.14, 0.56]]),
    ],
  },
  {
    id: "bird",
    category: "animal",
    size: { w: 0.22, h: 0.16 },
    anchor: "center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_3,
    strokes: [
      stroke(1, 0.005, BG, [[0.06, 0.52], [0.24, 0.34], [0.4, 0.4], [0.52, 0.56], [0.66, 0.4], [0.84, 0.36], [0.94, 0.5]]),
      stroke(2, 0.0045, GS, [[0.5, 0.56], [0.46, 0.72], [0.56, 0.78], [0.6, 0.64]]),
    ],
  },
  {
    id: "fish",
    category: "animal",
    size: { w: 0.24, h: 0.14 },
    anchor: "center",
    relations: ["above", "right", "left", "on"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.1, 0.5], [0.3, 0.2], [0.56, 0.16], [0.74, 0.32], [0.74, 0.68], [0.56, 0.84], [0.3, 0.8], [0.1, 0.5]]),
      stroke(2, 0.005, BG, [[0.74, 0.5], [0.94, 0.24], [0.94, 0.76], [0.74, 0.5]]),
      stroke(3, 0.0045, GS, [[0.28, 0.4], [0.32, 0.4], [0.32, 0.44], [0.28, 0.44], [0.28, 0.4]]),
    ],
  },
  {
    id: "butterfly",
    category: "animal",
    size: { w: 0.22, h: 0.2 },
    anchor: "center",
    relations: ["above", "right", "left"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.5, 0.5], [0.18, 0.14], [0.08, 0.34], [0.2, 0.5], [0.5, 0.5]]),
      stroke(2, 0.005, BG, [[0.5, 0.5], [0.82, 0.14], [0.92, 0.34], [0.8, 0.5], [0.5, 0.5]]),
      stroke(3, 0.005, BG, [[0.5, 0.5], [0.22, 0.82], [0.34, 0.94], [0.5, 0.72]]),
      stroke(4, 0.005, BG, [[0.5, 0.5], [0.78, 0.82], [0.66, 0.94], [0.5, 0.72]]),
      stroke(5, 0.0045, GS, [[0.5, 0.28], [0.5, 0.72]]),
    ],
  },
];
