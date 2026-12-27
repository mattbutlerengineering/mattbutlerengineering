import { describe, it, expect } from "vitest";
import { excludeBotReviews, isBotAuthor } from "../acmm/review-bots.js";
import { buildEntry } from "../acmm/review-burden-metrics.js";

const review = (author, state = "COMMENTED") => ({
  author,
  state,
  submittedAt: "2026-12-26T01:00:00Z",
});

const pr = (number, reviews) => ({
  number,
  author: { login: "owner" },
  reviews,
  createdAt: "2026-12-26T00:00:00Z",
  closedAt: "2026-12-26T02:00:00Z",
});

/** Serves `GET /pulls/{n}/reviews` shapes and records which PRs were asked for. */
function fakeRest(byNumber) {
  const calls = [];
  return {
    calls,
    listReviews(number) {
      calls.push(number);
      return byNumber[number] ?? [];
    },
  };
}

// `gh pr list --json reviews` reports a bot with a bare login and no type (#14085).
const SCANNER = { login: "github-advanced-security" };
const REST_SCANNER = { user: { login: "github-advanced-security[bot]", type: "Bot" } };

describe("isBotAuthor (#14085)", () => {
  it.each([
    [{ login: "dependabot[bot]" }, true],
    [{ login: "renovate", type: "Bot" }, true],
    [{ login: "renovate", is_bot: true }, true],
    [{ login: "carol", type: "User" }, false],
    [{ login: "carol" }, false],
    [undefined, false],
  ])("classifies %j as bot=%s", (author, expected) => {
    expect(isBotAuthor(author)).toBe(expected);
  });
});

describe("excludeBotReviews (#14085)", () => {
  it("drops a bot reviewer that gh reports with a bare login", () => {
    const rest = fakeRest({ 1: [REST_SCANNER, { user: { login: "carol", type: "User" } }] });
    const [result] = excludeBotReviews(
      [pr(1, [review(SCANNER), review({ login: "carol" })])],
      rest.listReviews
    );
    expect(result.reviews.map((r) => r.author.login)).toEqual(["carol"]);
  });

  it("asks once per distinct reviewer and leaves the input unchanged", () => {
    const rest = fakeRest({ 1: [REST_SCANNER] });
    const prs = [pr(1, [review(SCANNER)]), pr(2, [review(SCANNER)])];
    excludeBotReviews(prs, rest.listReviews);
    expect(rest.calls).toEqual([1]);
    expect(prs[0].reviews).toHaveLength(1);
  });

  it("needs no lookup when the login or type already says what it is", () => {
    const rest = fakeRest({});
    const [result] = excludeBotReviews(
      [pr(1, [review({ login: "x[bot]" }), review({ login: "carol", type: "User" })])],
      rest.listReviews
    );
    expect(rest.calls).toEqual([]);
    expect(result.reviews.map((r) => r.author.login)).toEqual(["carol"]);
  });

  it("throws rather than count a reviewer it cannot classify", () => {
    const rest = fakeRest({ 1: [] });
    expect(() => excludeBotReviews([pr(1, [review(SCANNER)])], rest.listReviews)).toThrow(
      /github-advanced-security/
    );
  });

  it("leaves a week of bot-only reviews classified as no formal review stage", () => {
    const rest = fakeRest({ 1: [REST_SCANNER] });
    const prs = excludeBotReviews([pr(1, [review(SCANNER)])], rest.listReviews);
    const entry = buildEntry({ days: 7, thresholdMinutes: 5, prs });
    expect(entry.summary.review_coverage).toBe("no-formal-review-stage");
    expect(entry.reviewers).toEqual([]);
  });
});
