import { describe, it, expect } from "vitest";
import { fetchClosedPrsForWindow, filterByWindow } from "../acmm/review-burden-metrics.js";

const NOW = Date.parse("2026-12-26T12:00:00Z");
const SINCE = NOW - 7 * 24 * 60 * 60 * 1000;

/** A gh client that serves `prs`, honouring `--search closed:a..b` and `--limit`. */
function fakeGhClient(prs) {
  const calls = [];
  return {
    calls,
    pr: {
      list(args) {
        calls.push(args);
        const [from, to] = args[args.indexOf("--search") + 1].replace("closed:", "").split("..");
        const limit = Number(args[args.indexOf("--limit") + 1]);
        return prs
          .filter((p) => p.closedAt.slice(0, 10) >= from && p.closedAt.slice(0, 10) <= to)
          .slice(0, limit);
      },
    },
  };
}

const makePrs = (count, closedAt, offset = 0) =>
  Array.from({ length: count }, (_, i) => ({
    number: offset + i + 1,
    author: { login: "a" },
    reviews: [],
    createdAt: closedAt,
    closedAt,
  }));

describe("fetchClosedPrsForWindow (#14077)", () => {
  it("counts more than 100 PRs closed in the window", () => {
    const client = fakeGhClient(makePrs(250, "2026-12-24T00:00:00Z"));
    const prs = filterByWindow(fetchClosedPrsForWindow(client, SINCE, NOW), SINCE);
    expect(prs).toHaveLength(250);
  });

  it("splits the date range when one query reaches the search cap", () => {
    const client = fakeGhClient([
      ...makePrs(700, "2026-12-20T00:00:00Z"),
      ...makePrs(700, "2026-12-25T00:00:00Z", 700),
    ]);
    expect(fetchClosedPrsForWindow(client, SINCE, NOW)).toHaveLength(1400);
    expect(client.calls.length).toBeGreaterThan(1);
  });

  it("asks for reviews and the number used to de-duplicate split ranges", () => {
    const client = fakeGhClient([]);
    fetchClosedPrsForWindow(client, SINCE, NOW);
    const [args] = client.calls;
    expect(args[args.indexOf("--json") + 1].split(",")).toEqual(
      expect.arrayContaining(["number", "author", "reviews", "createdAt", "closedAt"])
    );
  });

  it("throws rather than under-count when a single day reaches the cap", () => {
    const client = fakeGhClient(makePrs(1001, "2026-12-24T00:00:00Z"));
    expect(() => fetchClosedPrsForWindow(client, SINCE, NOW)).toThrow(/truncated/);
  });
});
