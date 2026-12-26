import { CHARACTER_PART_URLS, CHARACTER_PENCIL_URLS, CHARACTER_POSE_URLS } from "../assets/index.js";
import type { CharacterVisualState } from "./CharacterVisual.js";

export type CharacterPerformanceScene =
  | "meet"
  | "point-self"
  | "offer"
  | "observe"
  | "habit"
  | "draw"
  | "wait"
  | "recall"
  | "ending"
  | "idle"
  | "gift"
  | "reassure"
  | "habit-erase"
  | "handoff";

const SCENE_POSES: Partial<Record<CharacterPerformanceScene, keyof typeof CHARACTER_POSE_URLS>> = {
  meet: "observe",
  "point-self": "pointSelf",
  offer: "offerPencil",
  observe: "observe",
  habit: "sitWait",
  wait: "sitWait",
  recall: "observe",
  ending: "sitWait",
  gift: "pointBlank",
  reassure: "sitWait",
  "habit-erase": "offerPencil",
  handoff: "offerPencil",
};

const PARTIAL_STATE: Partial<Record<CharacterPerformanceScene, CharacterVisualState>> = {
  draw: "trying",
  idle: "idle",
};
const PART_ORDER = ["leftLeg", "rightLeg", "torso", "leftArm", "rightArm", "head", "leftEye", "rightEye"] as const;
type PoseName = keyof typeof CHARACTER_POSE_URLS;
let partImages: HTMLImageElement[] | null = null;
let pencilImage: HTMLImageElement | null = null;
let poseImages: Map<PoseName, HTMLImageElement> | null = null;
let performanceObserver: (() => void) | undefined;

function loadImage(url: string, onLoad: () => void): HTMLImageElement {
  const image = new Image();
  image.addEventListener("load", onLoad);
  image.src = url;
  return image;
}

function ensureAssets(): void {
  if (partImages && pencilImage && poseImages) return;
  const onLoad = (): void => performanceObserver?.();
  partImages = PART_ORDER.map((name) => loadImage(CHARACTER_PART_URLS[name], onLoad));
  pencilImage = loadImage(CHARACTER_PENCIL_URLS[1], onLoad);
  poseImages = new Map((Object.entries(CHARACTER_POSE_URLS) as [PoseName, string][]).map(([name, url]) => [name, loadImage(url, onLoad)]));
}

export class CharacterStagePerformance {
  private scene: CharacterPerformanceScene = "idle";
  private characterState: CharacterVisualState = "idle";
  private bobStartedAt = window.performance.now();

  public setScene(scene: CharacterPerformanceScene): void {
    if (this.scene === scene) return;
    this.scene = scene;
    this.characterState = PARTIAL_STATE[scene] ?? "observing";
    this.bobStartedAt = window.performance.now();
  }

  public setCharacterState(state: CharacterVisualState): void {
    this.characterState = state;
  }

  public setOnAssetsChanged(callback: () => void): void {
    performanceObserver = callback;
  }

  public getScene(): CharacterPerformanceScene {
    return this.scene;
  }

  public render(context: CanvasRenderingContext2D, width: number, height: number, time: number): void {
    if (typeof Image === "undefined") return;
    ensureAssets();
    const poseName = SCENE_POSES[this.scene];
    const pose = poseName ? poseImages?.get(poseName) : null;
    if (pose?.complete && pose.naturalWidth > 0 && !this.shouldDrawPencil()) {
      const maxWidth = Math.min(width * 0.31, 260);
      const maxHeight = Math.min(height * 0.55, 430);
      const scale = Math.min(maxWidth / pose.naturalWidth, maxHeight / pose.naturalHeight);
      const drawWidth = pose.naturalWidth * scale;
      const drawHeight = pose.naturalHeight * scale;
      context.drawImage(pose, Math.max(8, width * 0.035), height - drawHeight - 10, drawWidth, drawHeight);
      return;
    }
    this.renderParts(context, width, height, time);
  }

  private shouldDrawPencil(): boolean {
    return this.characterState === "trying" || this.scene === "habit-erase" || this.scene === "handoff";
  }

  private renderParts(context: CanvasRenderingContext2D, width: number, height: number, time: number): void {
    const unit = Math.min(width, height);
    const size = Math.min(unit * 0.17, 150);
    const bob = this.characterState === "idle" ? Math.sin((time - this.bobStartedAt) / 640) * size * 0.018 : 0;
    const tilt = this.characterState === "observing" ? -0.1 + Math.sin((time - this.bobStartedAt) / 450) * 0.025 : 0;
    const centerX = size * 0.82;
    const centerY = height * 0.69 + bob;
    context.save();
    context.translate(centerX, centerY);
    context.rotate(tilt);
    const scale = (size * 1.9) / 1312;
    const originX = -1312 / 2;
    const originY = -1199 * 0.52;
    context.scale(scale, scale);
    for (const [index, name] of PART_ORDER.entries()) {
      const image = partImages?.[index];
      if (CHARACTER_PART_URLS[name] && image?.complete && image.naturalWidth > 0) context.drawImage(image, originX, originY, 1312, 1199);
    }
    if (this.shouldDrawPencil() && pencilImage?.complete && pencilImage.naturalWidth > 0) {
      context.drawImage(pencilImage, 593, 706, 907, 799, 1312 * 0.66 + originX, 1199 * 0.47 + originY, 1312 * 0.28, 1199 * 0.09);
    }
    context.restore();
  }
}
