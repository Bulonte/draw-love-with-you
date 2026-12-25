import type { GameEvent, PhaseId } from "../shared/contracts.js";
import type { PhaseComplete, PhaseHandler } from "./PhaseStateMachine.js";

export interface PhaseCopy {
  title: string;
  prompt: string;
  playerCanStaySilent: boolean;
}

const PHASE_COPY: Record<PhaseId, PhaseCopy> = {
  BOOT: { title: "一张纸", prompt: "这里有一张纸。你可以先看看，也可以画下第一笔。", playerCanStaySilent: true },
  MEET: { title: "相遇", prompt: "纸上的小家伙发现了你。你想画什么都可以。", playerCanStaySilent: true },
  IDENTITY: { title: "认识彼此", prompt: "它正努力从你的线条里认识一点东西。", playerCanStaySilent: true },
  GIFT_MISUNDERSTANDING: { title: "一份小礼物", prompt: "也许它会把你的画理解成别的东西；误解也可以成为回应。", playerCanStaySilent: true },
  CHARACTER_HABIT: { title: "它的习惯", prompt: "小家伙会用自己的方式观察和回应。", playerCanStaySilent: true },
  CO_CREATION: { title: "一起画", prompt: "它留下一点未完成的形状，邀请你决定接下来是什么。", playerCanStaySilent: true },
  FREE_PAUSE: { title: "留白", prompt: "可以继续画，也可以一起安静一会儿。", playerCanStaySilent: true },
  CHARACTER_RECALL: { title: "它还记得", prompt: "小家伙从这张纸上找回刚才发生过的细节。", playerCanStaySilent: true },
  PLAYER_MOMENT: { title: "轮到你", prompt: "你可以再添一笔、改一改，或者什么也不做。", playerCanStaySilent: true },
  ENDING: { title: "最后的画面", prompt: "这张纸留下了你们真实画过的线条。想继续画或保持安静都可以。", playerCanStaySilent: true },
  DONE: { title: "谢谢你", prompt: "这次相遇留在了纸上。", playerCanStaySilent: true },
};

export function getPhaseCopy(phase: PhaseId): PhaseCopy { return PHASE_COPY[phase]; }

/** An explicit continue choice completes a phase; elapsed time alone never advances the story. */
export class TimedPhaseHandler implements PhaseHandler {
  private explicitReason: string | null = null;

  public constructor(private readonly phase: PhaseId) {}

  public enter(): void { this.explicitReason = null; }
  public update(_deltaTimeMs: number): void {}

  public handleEvent(event: GameEvent): PhaseComplete | null {
    if (event.phase_id !== this.phase) return null;
    if (event.type === "PLAYER_SUBMITTED_DRAWING" && (this.phase === "IDENTITY" || this.phase === "GIFT_MISUNDERSTANDING" || this.phase === "CO_CREATION")) {
      return { reason: "drawing_submitted" };
    }
    if (event.type === "PHASE_COMPLETED" && this.phase === "ENDING") return { reason: "ending_completed" };
    return null;
  }

  public requestCompletion(reason: string): void { this.explicitReason = reason; }
  public consumeCompletion(): PhaseComplete | null {
    if (!this.explicitReason) return null;
    const completion = { reason: this.explicitReason };
    this.explicitReason = null;
    return completion;
  }
  public exit(): void { this.explicitReason = null; }
}

export function createPhaseHandlers(): Partial<Record<PhaseId, PhaseHandler>> {
  return Object.fromEntries(Object.keys(PHASE_COPY).map((phase) => [phase, new TimedPhaseHandler(phase as PhaseId)])) as Partial<Record<PhaseId, PhaseHandler>>;
}
