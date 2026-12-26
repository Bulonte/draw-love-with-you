import type { ActionIntent, PhaseId } from "../shared/contracts.js";

export interface QueuedAction { actionId: string; intent: ActionIntent; phase: PhaseId; revision: number | null; }

export class ActionQueue {
  private readonly items: QueuedAction[] = [];
  private running = false;
  private activeCancel: (() => void) | null = null;
  private activeCancelled = false;
  private generation = 0;

  public enqueue(item: QueuedAction, execute: (item: QueuedAction) => Promise<void>): void {
    this.items.push({ ...item, intent: { ...item.intent } });
    void this.drain(execute);
  }

  public cancel(): void {
    this.generation += 1;
    this.items.length = 0;
    this.activeCancelled = this.activeCancel !== null;
    this.activeCancel?.();
    this.activeCancel = null;
  }

  public get length(): number { return this.items.length + (this.running && !this.activeCancelled ? 1 : 0); }

  private async drain(execute: (item: QueuedAction) => Promise<void>): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.activeCancelled = false;
    const currentGeneration = this.generation;
    try {
      while (this.items.length > 0 && currentGeneration === this.generation) {
        const item = this.items.shift();
        if (item) await new Promise<void>((resolve) => {
          this.activeCancel = resolve;
          void execute(item).finally(resolve);
        });
        this.activeCancel = null;
        this.activeCancelled = false;
      }
    } finally {
      this.running = false;
      if (this.items.length > 0) void this.drain(execute);
    }
  }
}
