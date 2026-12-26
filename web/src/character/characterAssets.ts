import { CHARACTER_PART_URLS, CHARACTER_PENCIL_URLS, CHARACTER_POSE_URLS } from "../assets/index.js";

/**
 * Shared character part/pose/pencil image loader. Both the L1 CharacterPerformer and the L2
 * CharacterStagePerformance fallback use the same cached HTMLImageElements.
 * Canvas: every part PNG uses the same 1312x1199 logical canvas.
 */
export const CHARACTER_CANVAS = { w: 1312, h: 1199 } as const;

export const PART_ORDER = ["leftLeg", "rightLeg", "torso", "leftArm", "rightArm", "head", "leftEye", "rightEye"] as const;
export type PartName = (typeof PART_ORDER)[number];

export type PoseName = keyof typeof CHARACTER_POSE_URLS;

interface CharacterAssets {
  parts: Record<PartName, HTMLImageElement>;
  pencils: HTMLImageElement[];
  poses: Map<PoseName, HTMLImageElement>;
  readyCount: number;
  totalCount: number;
}

let cached: CharacterAssets | null = null;
const listeners = new Set<() => void>();

function loadImage(url: string, onLoad: () => void): HTMLImageElement {
  const image = new Image();
  image.addEventListener("load", onLoad);
  image.addEventListener("error", onLoad);
  image.src = url;
  return image;
}

function ensureLoaded(): CharacterAssets {
  if (cached) return cached;
  const notify = (): void => {
    if (cached) cached.readyCount += 1;
    for (const listener of listeners) listener();
  };
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [name, loadImage(CHARACTER_PART_URLS[name], notify)]),
  ) as Record<PartName, HTMLImageElement>;
  const pencils = CHARACTER_PENCIL_URLS.map((url) => loadImage(url, notify));
  const poses = new Map<PoseName, HTMLImageElement>(
    (Object.entries(CHARACTER_POSE_URLS) as [PoseName, string][]).map(([name, url]) => [name, loadImage(url, notify)]),
  );
  const totalCount = PART_ORDER.length + pencils.length + poses.size;
  cached = { parts, pencils, poses, readyCount: 0, totalCount };
  return cached;
}

export function getCharacterAssets(): CharacterAssets {
  return ensureLoaded();
}

export function onCharacterAssetsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isImageReady(image: HTMLImageElement | undefined | null): image is HTMLImageElement {
  return Boolean(image && image.complete && image.naturalWidth > 0);
}

/** All eight body parts must be loaded before the L1 performer takes over; otherwise L2 renders. */
export function arePartsReady(assets: CharacterAssets = ensureLoaded()): boolean {
  return PART_ORDER.every((name) => isImageReady(assets.parts[name]));
}

export function arePosesReady(assets: CharacterAssets = ensureLoaded()): boolean {
  return [...assets.poses.values()].some((image) => isImageReady(image));
}
