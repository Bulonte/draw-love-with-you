export type AudioCue = "paper_touch" | "character_notice" | "character_draw" | "phase_enter" | "ending";

export class AudioCuePlayer {
  private readonly context: AudioContext | null = typeof AudioContext === "undefined" ? null : new AudioContext();

  public play(cue: AudioCue): void {
    if (!this.context) return;
    const frequencies: Record<AudioCue, number> = {
      paper_touch: 220,
      character_notice: 330,
      character_draw: 260,
      phase_enter: 180,
      ending: 392,
    };
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.frequency.value = frequencies[cue];
    gain.gain.setValueAtTime(0.0001, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.025, this.context.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.context.currentTime + 0.16);
    oscillator.connect(gain).connect(this.context.destination);
    oscillator.start();
    oscillator.stop(this.context.currentTime + 0.17);
  }
}
