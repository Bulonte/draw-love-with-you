import type { MotifDef } from "./types.js";
import { BG, GS, VARIANTS_2, VARIANTS_3, stroke } from "./helpers.js";

export const PLANT_MOTIFS: readonly MotifDef[] = [
  {
    id: "grass",
    category: "plant",
    size: { w: 0.26, h: 0.14 },
    anchor: "bottom-center",
    relations: ["below", "left", "right"],
    variants: VARIANTS_3,
    strokes: [
      stroke(1, 0.005, BG, [[0.2, 0.95], [0.24, 0.7], [0.3, 0.48]]),
      stroke(2, 0.005, BG, [[0.4, 0.95], [0.42, 0.65], [0.48, 0.38]]),
      stroke(3, 0.005, BG, [[0.58, 0.95], [0.62, 0.68], [0.66, 0.5]]),
      stroke(4, 0.005, BG, [[0.78, 0.95], [0.8, 0.72], [0.86, 0.56]]),
      stroke(5, 0.004, GS, [[0.12, 0.95], [0.88, 0.95]]),
    ],
  },
  {
    id: "flower",
    category: "plant",
    size: { w: 0.18, h: 0.26 },
    anchor: "bottom-center",
    relations: ["below", "left", "right", "on"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.5, 0.2], [0.42, 0.1], [0.5, 0.04], [0.58, 0.1], [0.5, 0.2]]),
      stroke(2, 0.005, BG, [[0.62, 0.3], [0.76, 0.24], [0.8, 0.34], [0.68, 0.4], [0.62, 0.3]]),
      stroke(3, 0.005, BG, [[0.58, 0.44], [0.68, 0.52], [0.6, 0.58], [0.5, 0.5], [0.58, 0.44]]),
      stroke(4, 0.005, BG, [[0.42, 0.44], [0.32, 0.52], [0.4, 0.58], [0.5, 0.5], [0.42, 0.44]]),
      stroke(5, 0.005, BG, [[0.38, 0.3], [0.24, 0.24], [0.2, 0.34], [0.32, 0.4], [0.38, 0.3]]),
      stroke(6, 0.0045, GS, [[0.48, 0.32], [0.52, 0.32], [0.52, 0.36], [0.48, 0.36], [0.48, 0.32]]),
      stroke(7, 0.005, BG, [[0.5, 0.52], [0.5, 0.95]]),
      stroke(8, 0.005, BG, [[0.5, 0.78], [0.62, 0.7], [0.68, 0.8], [0.52, 0.84]]),
    ],
  },
  {
    id: "tree",
    category: "plant",
    size: { w: 0.24, h: 0.3 },
    anchor: "bottom-center",
    relations: ["below", "left", "right"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.44, 0.95], [0.45, 0.6]]),
      stroke(2, 0.005, BG, [[0.56, 0.95], [0.55, 0.6]]),
      stroke(3, 0.005, BG, [[0.5, 0.08], [0.68, 0.14], [0.8, 0.28], [0.82, 0.44], [0.72, 0.56], [0.58, 0.62], [0.42, 0.62], [0.28, 0.56], [0.18, 0.44], [0.2, 0.28], [0.32, 0.14], [0.5, 0.08]]),
    ],
  },
  {
    id: "bush",
    category: "plant",
    size: { w: 0.24, h: 0.14 },
    anchor: "bottom-center",
    relations: ["below", "left", "right"],
    variants: VARIANTS_2,
    strokes: [
      stroke(1, 0.005, BG, [[0.1, 0.85], [0.14, 0.62], [0.28, 0.5], [0.4, 0.54], [0.5, 0.38], [0.64, 0.42], [0.72, 0.54], [0.86, 0.62], [0.9, 0.85], [0.1, 0.85]]),
    ],
  },
];
