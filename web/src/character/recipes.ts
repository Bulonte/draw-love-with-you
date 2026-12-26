import type { CharacterActionId } from "../shared/contracts.js";
import type { ReactionRecipeId } from "../game/ReactionPolicy.js";

export interface RecipeStep {
  clip: CharacterActionId;
  target?: "drawing" | "point" | "none";
  durationMs?: number;
  pauseAfterMs?: number;
  /** Inserts one stroke-by-stroke drawing at this step. */
  drawingSlot?: boolean;
}

export interface ActionRecipe {
  id: ReactionRecipeId;
  steps: RecipeStep[];
}

/** §6.2.4 six reaction recipes; every clip is a whitelisted CharacterActionId. */
export const ACTION_RECIPES: readonly ActionRecipe[] = [
  {
    id: "reaction.add_detail",
    steps: [
      { clip: "LOOK_AT_DRAWING", target: "drawing", durationMs: 700 },
      { clip: "TILT_HEAD", target: "drawing", durationMs: 500 },
      { clip: "APPROACH_DRAWING", target: "point", durationMs: 600 },
      { clip: "DRAW_ON_OWN_LAYER", target: "point", durationMs: 1400, drawingSlot: true },
      { clip: "WAIT_FOR_PLAYER", target: "none", durationMs: 1200 },
    ],
  },
  {
    id: "reaction.relay",
    steps: [
      { clip: "LOOK_AT_DRAWING", target: "drawing", durationMs: 600 },
      { clip: "TILT_HEAD", target: "drawing", durationMs: 450 },
      { clip: "DRAW_ON_OWN_LAYER", target: "point", durationMs: 1400, drawingSlot: true },
      { clip: "WAIT_FOR_PLAYER", target: "none", durationMs: 1200 },
    ],
  },
  {
    id: "reaction.echo",
    steps: [
      { clip: "LOOK_AT_DRAWING", target: "drawing", durationMs: 500 },
      { clip: "PICK_UP_DRAWING", target: "drawing", durationMs: 700 },
      { clip: "DRAW_ON_OWN_LAYER", target: "point", durationMs: 1400, drawingSlot: true },
      { clip: "PUSH_DRAWING_TO_PLAYER", target: "drawing", durationMs: 900 },
    ],
  },
  {
    id: "reaction.offer",
    steps: [
      { clip: "HAPPY_SMALL", target: "none", durationMs: 600 },
      { clip: "HESITATE", target: "drawing", durationMs: 500 },
      { clip: "DRAW_ON_OWN_LAYER", target: "point", durationMs: 1400, drawingSlot: true },
      { clip: "PUSH_DRAWING_TO_PLAYER", target: "drawing", durationMs: 900 },
    ],
  },
  {
    id: "reaction.hesitate",
    steps: [
      { clip: "LOOK_AT_DRAWING", target: "drawing", durationMs: 700 },
      { clip: "APPROACH_DRAWING", target: "point", durationMs: 550 },
      { clip: "TILT_HEAD", target: "drawing", durationMs: 500 },
      { clip: "HESITATE", target: "drawing", durationMs: 650 },
      { clip: "WAIT_FOR_PLAYER", target: "none", durationMs: 1200 },
    ],
  },
  {
    id: "reaction.refuse",
    steps: [
      { clip: "LOOK_AT_DRAWING", target: "drawing", durationMs: 500 },
      { clip: "REFUSE_GENTLY", target: "none", durationMs: 800 },
      { clip: "SAD_SMALL", target: "none", durationMs: 800 },
      { clip: "WAIT_FOR_PLAYER", target: "none", durationMs: 1200 },
    ],
  },
];

const RECIPES_BY_ID = new Map<string, ActionRecipe>(ACTION_RECIPES.map((recipe) => [recipe.id, recipe]));

export function getActionRecipe(id: string): ActionRecipe | undefined {
  return RECIPES_BY_ID.get(id);
}
