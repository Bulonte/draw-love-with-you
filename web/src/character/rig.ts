/**
 * Rig anchors in the shared 1312x1199 character canvas.
 *
 * The numeric values were calibrated against the part PNGs in web/public/assets/character:
 * - The body is centered on x = 656 (half of 1312) and the feet sit around y = 1120.
 * - headPivot is where the head meets the torso (~y = 520), so tilt rotates around the neck.
 * - Shoulders sit near the top corners of the torso (x 540 / 780, y 660).
 * - Pupils sit inside the eyes around y = 430; the eye PNGs follow the head transform.
 * - pencilGrip is the lower-right hand area (x 880, y 800) where the pencil PNG is anchored.
 * Re-run scripts/calibrate-rig (or overlay the parts manually) if the part PNGs change.
 */
export const RIG = {
  canvas: { w: 1312, h: 1199 },
  /** Character center of gravity / foot reference point. */
  origin: { x: 656, y: 1120 },
  headPivot: { x: 656, y: 520 },
  leftShoulder: { x: 540, y: 660 },
  rightShoulder: { x: 780, y: 660 },
  leftPupil: { x: 600, y: 430 },
  rightPupil: { x: 720, y: 430 },
  pencilGrip: { x: 880, y: 800 },
  /** Draw rectangle used when blitting each part PNG so (0,0) of the canvas sits at the rig origin. */
  partDrawRect: { x: -656, y: -623, w: 1312, h: 1199 },
  /** Maximum pupil offset in logical canvas pixels, driven by gaze (-1..1). */
  maxPupilOffset: 8,
  /** Pencil sprite source rectangle inside pencil-left.png (from the previous L2 implementation). */
  pencilSprite: { x: 593, y: 706, w: 907, h: 799 },
} as const;
