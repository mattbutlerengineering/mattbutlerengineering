import { describe, expect, it } from "vitest";
import { namesAllergen } from "./allergens.js";

describe("namesAllergen", () => {
  it.each([
    "Does the soup have shrimp?",
    "¿Lleva almendras?",
    "Il y a du blé ?",
    "sans œufs",
    "Je suis céliaque.",
  ])("%j names an allergen", (text) => {
    expect(namesAllergen(text)).toBe(true);
  });

  it.each([
    "Is a table available?",
    "eggplant",
    "doughnuts",
    "We are 15 minutes late",
    "¿A qué hora abren?",
  ])("%j names none", (text) => {
    expect(namesAllergen(text)).toBe(false);
  });
});
