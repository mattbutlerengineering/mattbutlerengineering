import { describe, expect, it } from "vitest";
import { namesAllergen } from "./allergens.js";

describe("namesAllergen", () => {
  it.each([
    "Does the soup have shrimp?",
    "¿Lleva almendras?",
    "Il y a du blé ?",
    "sans œufs",
    "Je suis céliaque.",
    "Gluten intolerant",
    "gluten-sensitive",
    "Intolerante al gluten",
    "sensibilidad al gluten",
    "intolérance au gluten",
    "Sensible au gluten",
    "No octopus",
    "pulpo",
    "poulpe",
    "barley",
    "rye",
    "oats",
    "cebada",
    "centeno",
    "avena",
    "orge",
    "seigle",
    "avoine",
    "altramuces",
    "salmon",
    "tuna",
    "anchovies",
    "cod",
    "atún",
    "bacalao",
    "saumon",
    "thon",
    "anchois",
  ])("%j names an allergen", (text) => {
    expect(namesAllergen(text)).toBe(true);
  });

  it.each([
    "Is a table available?",
    "eggplant",
    "gluten-free",
    "sin gluten",
    "Birthday, bring the dessert code",
    "Next to the coat rack",
    "Marathon runners",
    "Georges is hosting",
    "doughnuts",
    "We are 15 minutes late",
    "¿A qué hora abren?",
  ])("%j names none", (text) => {
    expect(namesAllergen(text)).toBe(false);
  });
});
