import {
  ERASER_RUB_URL,
  PAPER_RUSTLE_URL,
  PAPER_SLIDE_URL,
  PENCIL_DRAW_LOOP_URL,
  PENCIL_LIFT_URL,
  PENCIL_PLACE_URL,
  PENCIL_TAP_URL,
  SOFT_STEP_URL,
} from "./AudioAssets.js";

export type AudioCue =
  | "paper_touch"
  | "character_notice"
  | "character_draw"
  | "phase_enter"
  | "ending"
  | "pencil_down"
  | "pencil_up"
  | "drawing_start"
  | "drawing_stop"
  | "paper_move"
  | "erase"
  | "character_step"
  | "character_pencil";

const CUE_URLS: Partial<Record<AudioCue, string>> = {
  paper_touch: PAPER_RUSTLE_URL,
  character_notice: PENCIL_TAP_URL,
  character_draw: PENCIL_DRAW_LOOP_URL,
  pencil_down: PENCIL_PLACE_URL,
  pencil_up: PENCIL_LIFT_URL,
  drawing_start: PENCIL_DRAW_LOOP_URL,
  drawing_stop: PENCIL_LIFT_URL,
  paper_move: PAPER_SLIDE_URL,
  erase: ERASER_RUB_URL,
  character_step: SOFT_STEP_URL,
  character_pencil: PENCIL_TAP_URL,
};

export class AudioCuePlayer {
  private readonly audio = new Map<AudioCue, HTMLAudioElement>();
  private readonly activeLoops = new Map<AudioCue, HTMLAudioElement>();

  public constructor() {
    for (const [cue, url] of Object.entries(CUE_URLS) as [AudioCue, string][]) {
      const audio = new Audio(url);
      audio.preload = "auto";
      this.audio.set(cue, audio);
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "hidden") return;
      this.stop("drawing_start");
      this.stop("character_draw");
    });
  }

  public play(cue: AudioCue): void {
    if (cue === "drawing_start" || cue === "character_draw") {
      this.startLoop(cue);
      return;
    }
    const audio = this.audio.get(cue);
    if (!audio) return;
    audio.loop = false;
    audio.currentTime = 0;
    void audio.play().catch(() => undefined);
  }

  public stop(cue: "drawing_start" | "character_draw"): void {
    const audio = this.audio.get(cue);
    if (!audio) return;
    audio.pause();
    audio.currentTime = 0;
    this.activeLoops.delete(cue);
  }

  private startLoop(cue: "drawing_start" | "character_draw"): void {
    if (this.activeLoops.has(cue)) return;
    const audio = this.audio.get(cue);
    if (!audio) return;
    audio.loop = true;
    this.activeLoops.set(cue, audio);
    audio.currentTime = 0;
    void audio.play().catch(() => {
      if (this.activeLoops.get(cue) === audio) this.activeLoops.delete(cue);
    });
  }
}
