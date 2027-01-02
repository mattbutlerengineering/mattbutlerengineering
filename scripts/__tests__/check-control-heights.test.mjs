import { describe, expect, it } from "vitest";
import { controlHeightProblems } from "../check-control-heights.mjs";

describe("ADR-108 control height check", () => {
  it("passes on the current Rialto control stylesheets", () => {
    expect(controlHeightProblems()).toEqual([]);
  });
});
