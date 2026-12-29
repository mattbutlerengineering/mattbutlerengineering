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
    "Sensitive to gluten",
    "sensitivity to gluten",
    "seafood",
    "frutos de mar",
    "avenas",
    "meros",
    "lottes",
    "tilapia",
    "red snapper",
    "pollock",
  ])("%j names an allergen", (text) => {
    expect(namesAllergen(text)).toBe(true);
  });

  it.each([
    ["salmon", "salmón", "saumon"],
    ["tunas", "atunes", "thons"],
    ["anchovy", "boquerones", "anchois"],
    ["cod", "bacalao", "cabillaud"],
    ["trout", "trucha", "truite"],
    ["sardines", "sardinas", "sardines"],
    ["mackerel", "caballa", "maquereau"],
    ["hake", "merluza", "merlu"],
    ["herring", "arenque", "hareng"],
    ["halibut", "fletán", "flétan"],
    ["haddock", "eglefino", "aiglefin"],
    ["sea bass", "lubina", "loup de mer"],
    ["sea bream", "besugo", "dorade"],
    ["Dover sole", "lenguado", "limande"],
    ["turbot", "rodaballo", "turbot"],
    ["swordfish", "pez espada", "espadon"],
    ["grouper", "mero", "mérou"],
    ["monkfish", "pescado", "lotte"],
    ["octopus", "pulpo", "poulpe"],
  ])("names %s, %s and %s", (...names) => {
    expect(names.filter((name) => !namesAllergen(name))).toEqual([]);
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
    "un serveur avenant",
    "Hakeem and Colin are regulars",
    "Sole guest tonight",
    "Seat at the bar",
    "Table by the grape vines",
    "doughnuts",
    "We are 15 minutes late",
    "¿A qué hora abren?",
  ])("%j names none", (text) => {
    expect(namesAllergen(text)).toBe(false);
  });
});
