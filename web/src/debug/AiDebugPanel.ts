import type { AiMode } from "../shared/contracts.js";

declare global { interface ImportMeta { readonly env: { readonly DEV: boolean }; } }

import type { AnalyzeTrace } from "../ai/AiClient.js";

export interface AiDebugSnapshot { phase: string; drawings: readonly { drawing_id: string; revision: number }[]; events: readonly string[]; }

/** Development-only readout; it receives copied, non-secret game state only. */
export class AiDebugPanel {
  private readonly element: HTMLElement | null;
  private enabled = false;
  private mode: AiMode = "demo";
  private fallback = false;
  private message = "";
  private readonly traces: AnalyzeTrace[] = [];

  public constructor(private readonly snapshot: () => AiDebugSnapshot) {
    this.element = import.meta.env.DEV ? document.createElement("details") : null;
    if (!this.element) return;
    this.element.className = "status ai-debug";
    const summary = document.createElement("summary");
    summary.textContent = "AI 调试信息";
    this.element.append(summary);
    document.querySelector("main")?.append(this.element);
  }

  public updateMode(mode: AiMode, fallback: boolean, message = ""): void {
    this.mode = mode;
    this.fallback = fallback;
    this.message = message;
    this.render();
  }

  public recordTrace(trace: AnalyzeTrace): void {
    this.traces.push({ ...trace });
    if (this.traces.length > 40) this.traces.shift();
    this.render();
  }

  private render(): void {
    this.enabled = true;
    if (!this.element) return;
    this.element.dataset.mode = this.mode;
    const detail = document.createElement("pre");
    const state = this.snapshot();
    detail.textContent = JSON.stringify({ mode: this.mode, fallback: this.fallback, message: this.message, phase: state.phase, drawings: state.drawings, recentEvents: state.events.slice(-8), requests: this.traces }, null, 2);
    const old = this.element.querySelector("pre");
    old?.remove();
    this.element.append(detail);
    this.element.hidden = !this.enabled;
  }
}
