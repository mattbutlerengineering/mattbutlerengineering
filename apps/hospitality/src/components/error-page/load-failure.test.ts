import { describe, expect, it } from "vitest";
import { ApiClientError } from "@mbe/api-client";
import { connectionLost } from "../../test/api-errors.js";
import { mayLoadLater } from "./load-failure.js";

const answered = (status: number) =>
  new ApiClientError({ type: "about:blank", title: "x", status, detail: "x" }, "GET", "/x");

describe("mayLoadLater (#14431)", () => {
  it.each([408, 429, 500, 503])("a %i can work on the next try", (status) => {
    expect(mayLoadLater(answered(status))).toBe(true);
  });

  it.each([400, 401, 403, 404, 410])("a %i is the answer", (status) => {
    expect(mayLoadLater(answered(status))).toBe(false);
  });

  it("a lost connection can work on the next try; no error is no failure", () => {
    expect(mayLoadLater(connectionLost())).toBe(true);
    expect(mayLoadLater(null)).toBe(false);
  });
});
