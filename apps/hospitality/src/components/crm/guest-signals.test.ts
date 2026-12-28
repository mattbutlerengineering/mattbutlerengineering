import { classifyGuestSegment } from "@mbe/types";
import { describe, it, expect, afterEach } from "vitest";
import { localeRuntime } from "../../i18n/runtime.js";
import esMX from "../../i18n/catalogs/es-MX.json";
import {
  isAllergyTag,
  getSegmentLabel,
  getSegmentVariant,
  getRiskVariant,
  dietaryRestrictionText,
} from "./guest-signals.js";

describe("guest-signals", () => {
  describe("isAllergyTag", () => {
    it.each(["nut allergy", "Shellfish", "no dairy", "peanut-free", "Allergy: sesame"])(
      "%j is an allergy tag",
      (tag) => {
        expect(isAllergyTag(tag)).toBe(true);
      }
    );

    it.each([
      "allergic to strawberries",
      "sesame",
      "no eggs",
      "fish",
      "soy",
      "Celiac",
      "coeliac disease",
      "lactose intolerant",
      "Cow's milk",
      "carries an EpiPen, anaphylaxis",
      "alérgica a las fresas",
      "sin huevo",
      "mariscos",
      "allergie aux fraises",
      "fruits de mer",
      "œufs",
      "sans noix",
      "cacahuete",
      "sin cacahuates",
      "cacahuètes",
      "cacahouètes",
      "fruits à coque",
      "écrevisses",
      "langoustines",
      "calamari",
      "cœliaque",
      "celíaco",
      "no shrimp",
      "prawns",
      "crab",
      "lobster",
      "oysters",
      "camarones",
      "gambas",
      "crevettes",
      "crustáceos",
      "sans crustacés",
      "moluscos",
      "mollusques",
      "almonds",
      "cashews",
      "pistachios",
      "pecans",
      "coconut",
      "almendras",
      "amandes",
      "anacardos",
      "noix de cajou",
      "pistachos",
      "avellanas",
      "wheat",
      "trigo",
      "blé",
      "mustard",
      "mostaza",
      "moutarde",
      "sulfites",
      "celery",
      "céleri",
      "lupin",
    ])("%j is an allergy tag (#14465)", (tag) => {
      expect(isAllergyTag(tag)).toBe(true);
    });

    it.each([
      "vegetarian",
      "gluten-free",
      "vegan",
      "halal",
      "kosher",
      "veggie",
      "no pork",
      "",
      "sin gluten",
      "sans gluten",
      "no eggplant",
      "nutrition conscious",
      "butternut squash",
      "no donuts",
      "bleu cheese",
      "mani-pedi",
    ])("%j is not an allergy tag", (tag) => {
      expect(isAllergyTag(tag)).toBe(false);
    });
  });

  describe("getSegmentLabel", () => {
    it("is VIP on a vip tag regardless of case", () => {
      expect(getSegmentLabel(1, ["vip"])).toBe("VIP");
      expect(getSegmentLabel(1, ["VIP"])).toBe("VIP");
    });

    it("is VIP at ten or more visits without a tag", () => {
      expect(getSegmentLabel(10, null)).toBe("VIP");
      expect(getSegmentLabel(12, [])).toBe("VIP");
    });

    it("is Repeat from the second visit", () => {
      expect(getSegmentLabel(2, null)).toBe("Repeat");
      expect(getSegmentLabel(9, ["regular"])).toBe("Repeat");
    });

    it("is New otherwise", () => {
      expect(getSegmentLabel(0, null)).toBe("New");
      expect(getSegmentLabel(1, [])).toBe("New");
    });
  });

  describe("agreement with the shared segment rule (server counts use the same predicate)", () => {
    it.each([
      [2, ["vip"], "VIP"],
      [9, [], "Repeat"],
      [10, null, "VIP"],
      [7, null, "Repeat"],
      [0, null, "New"],
      [1, null, "New"],
    ] as const)("%i visits, tags %j -> %s", (visits, tags, expected) => {
      expect(getSegmentLabel(visits, tags)).toBe(classifyGuestSegment(visits, tags));
      expect(getSegmentLabel(visits, tags)).toBe(expected);
    });
  });

  describe("getSegmentVariant", () => {
    it.each([
      ["VIP", "accent"],
      ["Repeat", "success"],
      ["New", "neutral"],
    ] as const)("%s → %s", (label, variant) => {
      expect(getSegmentVariant(label)).toBe(variant);
    });
  });

  // Lifted from GuestCard so the history strip (M2.7) reads the same thresholds.
  describe("getRiskVariant", () => {
    it.each([
      ["risky", "error"],
      ["standard", "warning"],
      ["trusted", "neutral"],
    ] as const)("%s → %s", (score, variant) => {
      expect(getRiskVariant(score)).toBe(variant);
    });
  });

  describe("dietaryRestrictionText", () => {
    afterEach(async () => {
      await localeRuntime.i18n.changeLanguage("en-US");
    });

    it("translates a known dietary-restriction option through the catalog", async () => {
      localeRuntime.i18n.addResourceBundle("es-MX", "translation", esMX, true, true);
      await localeRuntime.i18n.changeLanguage("es-MX");
      expect(dietaryRestrictionText("nut-free")).toBe("sin frutos secos");
    });

    it("passes free-text restrictions through unchanged (no catalog entry)", () => {
      expect(dietaryRestrictionText("nut allergy")).toBe("nut allergy");
    });
  });
});
