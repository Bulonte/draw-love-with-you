import { describe, expect, it } from "vitest";
import { ACTION_RECIPES, getActionRecipe } from "./recipes.js";
import { CHARACTER_ACTIONS } from "../shared/contracts.js";
import { REACTION_RECIPE_IDS } from "../game/ReactionPolicy.js";

describe("recipes", () => {
  it("defines all six reaction recipes", () => {
    expect(ACTION_RECIPES).toHaveLength(6);
    expect(ACTION_RECIPES.map((recipe) => recipe.id).sort()).toEqual([...REACTION_RECIPE_IDS].sort());
  });

  it("uses only whitelisted CharacterActionIds and durations in 200..5000ms", () => {
    for (const recipe of ACTION_RECIPES) {
      expect(recipe.steps.length).toBeGreaterThan(0);
      for (const step of recipe.steps) {
        expect(CHARACTER_ACTIONS).toContain(step.clip);
        if (step.durationMs !== undefined) {
          expect(step.durationMs).toBeGreaterThanOrEqual(200);
          expect(step.durationMs).toBeLessThanOrEqual(5000);
        }
      }
    }
  });

  it("includes a drawingSlot only in recipes that paint", () => {
    const slots = ACTION_RECIPES.filter((recipe) => recipe.steps.some((step) => step.drawingSlot)).map((recipe) => recipe.id).sort();
    expect(slots).toEqual(["reaction.add_detail", "reaction.echo", "reaction.offer", "reaction.relay"]);
    expect(getActionRecipe("reaction.hesitate")?.steps.some((step) => step.drawingSlot)).toBe(false);
    expect(getActionRecipe("reaction.refuse")?.steps.some((step) => step.drawingSlot)).toBe(false);
  });

  it("makes hesitation visibly approach and inspect the submitted drawing before waiting", () => {
    expect(getActionRecipe("reaction.hesitate")?.steps.map((step) => step.clip)).toEqual([
      "LOOK_AT_DRAWING", "APPROACH_DRAWING", "TILT_HEAD", "HESITATE", "WAIT_FOR_PLAYER",
    ]);
  });

  it("starts every recipe by looking at the drawing or reacting", () => {
    for (const recipe of ACTION_RECIPES) {
      expect(["LOOK_AT_DRAWING", "HAPPY_SMALL"]).toContain(recipe.steps[0]!.clip);
    }
  });
});
