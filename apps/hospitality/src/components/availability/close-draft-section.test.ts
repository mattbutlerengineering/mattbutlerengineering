import { describe, expect, it } from "vitest";
import type { AvailabilityBlock, Table } from "@mbe/types";
import {
  buildCloseBlock,
  buildCloseBlocks,
  closureForm,
  isEditableClosure,
  validateClose,
  type CloseForm,
} from "./close-draft.js";
import { sectionMembership } from "./section-membership.js";

const TODAY = "2026-12-01";

const form = (patch: Partial<CloseForm> = {}): CloseForm => ({
  what: { kind: "section", sectionId: "sec-bar" },
  when: { kind: "date", date: "2026-12-24" },
  fromMinute: null,
  staffNote: "",
  guestMessage: "",
  ...patch,
});

const table = (id: string, sectionId: string | null) => ({ id, sectionId }) as Table;

const MEMBERSHIP = sectionMembership([
  table("t1", "sec-bar"),
  table("t2", "sec-bar"),
  table("t3", "sec-main"),
  table("t4", null),
]);

describe("sectionMembership", () => {
  it("groups table ids by section and leaves out tables with no section", () => {
    expect(MEMBERSHIP.get("sec-bar")).toEqual(["t1", "t2"]);
    expect(MEMBERSHIP.get("sec-main")).toEqual(["t3"]);
    expect(MEMBERSHIP.size).toBe(2);
  });
});

describe("closing one section (ADR-032 / V2)", () => {
  it("builds a V2 section block", () => {
    expect(buildCloseBlock(form(), "r", TODAY, MEMBERSHIP)).toMatchObject({
      id: "r",
      targetKind: "section",
      sectionId: "sec-bar",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
    });
  });

  it("builds one section block per picked date", () => {
    const blocks = buildCloseBlocks(
      form({ when: { kind: "dates", dates: ["2026-12-24", "2026-12-25"] } }),
      (date) => `r-${date}`,
      TODAY,
      MEMBERSHIP
    );
    expect(
      blocks.map((b) => [b.startsOn, b.targetKind === "section" ? b.sectionId : null])
    ).toEqual([
      ["2026-12-24", "sec-bar"],
      ["2026-12-25", "sec-bar"],
    ]);
  });

  it("needs a section before Next", () => {
    expect(validateClose(form({ what: { kind: "section", sectionId: "" } }), TODAY)).toBe("what");
    expect(validateClose(form(), TODAY)).toBeNull();
  });

  it("offers Edit on a saved section block, and rebuilds the form from it", () => {
    const b: AvailabilityBlock = {
      id: "c1",
      targetKind: "section",
      sectionId: "sec-bar",
      startsOn: "2026-12-24",
      endsOn: "2026-12-24",
      repeatWeekdays: [],
      excludedDates: [],
      source: "manual",
    };
    expect(isEditableClosure(b)).toBe(true);
    expect(closureForm(b).what).toEqual({ kind: "section", sectionId: "sec-bar" });
  });
});
