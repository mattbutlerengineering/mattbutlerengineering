import { describe, it, expect } from "vitest";
import {
  mapIssue,
  mapPr,
  mapPrFile,
  mapLabel,
  mapWorkflowRun,
  mapPrCommit,
  mapPrReview,
  splitCommitMessage,
  SEARCH_API_GAP_FIELDS,
} from "./rest-mappers.js";

describe("mapIssue", () => {
  it("maps REST issue fields to gh-CLI camelCase names", () => {
    const mapped = mapIssue({
      number: 5,
      title: "bug",
      state: "open",
      state_reason: null,
      labels: [{ name: "ready", color: "abc123", description: null }, "bug"],
      created_at: "2026-01-01T00:00:00Z",
      closed_at: null,
      user: { login: "octocat" },
    });

    expect(mapped).toMatchObject({
      number: 5,
      title: "bug",
      state: "OPEN",
      labels: [{ name: "ready", color: "abc123", description: null }, { name: "bug" }],
      createdAt: "2026-01-01T00:00:00Z",
      closedAt: null,
      author: { login: "octocat" },
    });
  });
});

describe("mapPr", () => {
  it("maps an open PR", () => {
    const mapped = mapPr({ number: 1, title: "fix", state: "open", head: { ref: "fix/x" } });
    expect(mapped.state).toBe("OPEN");
    expect(mapped.headRefName).toBe("fix/x");
  });

  it("maps a merged PR to state MERGED regardless of raw.state", () => {
    const mapped = mapPr({
      number: 1,
      title: "fix",
      state: "closed",
      merged_at: "2026-01-02T00:00:00Z",
    });
    expect(mapped.state).toBe("MERGED");
    expect(mapped.mergedAt).toBe("2026-01-02T00:00:00Z");
  });

  it("maps a merged PR from a Search API item, which nests merged_at under pull_request", () => {
    const mapped = mapPr({
      number: 1,
      title: "fix",
      state: "closed",
      pull_request: { merged_at: "2026-01-02T00:00:00Z" },
    });
    expect(mapped.state).toBe("MERGED");
    expect(mapped.mergedAt).toBe("2026-01-02T00:00:00Z");
  });

  it("maps a closed-not-merged PR to state CLOSED", () => {
    const mapped = mapPr({ number: 1, title: "fix", state: "closed", merged_at: null });
    expect(mapped.state).toBe("CLOSED");
  });
});

// ── Search API field completeness (#15287, #15289) ──────
//
// `GET /search/issues` returns a reduced PR shape: no `head`, no
// `additions`/`deletions`/`merge_commit_sha`. Two fields that `mapPr` reads
// straight off those keys (`headRefName` in #15289, `mergedAt`'s sibling path
// in #15287) have each gone silently undefined from a Search-sourced item
// before anyone noticed — once as a wrong metric, once as an unset field. A
// per-field regression test only pins the one already found; this asserts
// the invariant directly, so a *third* field added to `RawPr`/`mapPr` that
// only a full PR-detail response carries must be a deliberate, named
// decision (`SEARCH_API_GAP_FIELDS`), not a silent gap nobody wrote down.
describe("mapPr / Search API field completeness", () => {
  // The real shape of a PR item under `items` in a `/search/issues` response.
  const SEARCH_SOURCED_PR = {
    number: 7,
    title: "fix: x",
    body: "d",
    state: "open",
    labels: [{ name: "bug", color: "d73a4a", description: null }],
    created_at: "2026-01-01T00:00:00Z",
    closed_at: null,
    user: { login: "octocat" },
    pull_request: { merged_at: null },
  };

  // The real shape of `GET /repos/{o}/{r}/pulls/{n}` (or a list-endpoint item
  // once `enrichPrStats` has filled in the detail-only fields) for the same PR.
  const FULL_DETAIL_PR = {
    ...SEARCH_SOURCED_PR,
    head: { ref: "fix/x" },
    additions: 10,
    deletions: 2,
    merge_commit_sha: "abc123",
  };

  it("leaves every mapped field defined on a Search-sourced item, or names it in SEARCH_API_GAP_FIELDS", () => {
    const fromSearch = mapPr(SEARCH_SOURCED_PR);
    const fromFullDetail = mapPr(FULL_DETAIL_PR);

    const undocumentedGaps = Object.keys(fromFullDetail).filter(
      (key) =>
        fromFullDetail[key] !== undefined &&
        fromSearch[key] === undefined &&
        !SEARCH_API_GAP_FIELDS.includes(key)
    );

    expect(undocumentedGaps).toEqual([]);
  });

  it("documents exactly the fields a Search-sourced item cannot supply", () => {
    // Pinned so an edit to the allowlist is a visible, reviewed diff, not a
    // silent widening of what's allowed to go missing.
    expect([...SEARCH_API_GAP_FIELDS].sort()).toEqual(
      ["additions", "deletions", "headRefName", "mergeCommit"].sort()
    );
  });
});

describe("mapPrFile", () => {
  it("renames filename to path", () => {
    expect(mapPrFile({ filename: "src/x.ts", additions: 1, deletions: 2 })).toEqual({
      path: "src/x.ts",
      additions: 1,
      deletions: 2,
    });
  });
});

describe("mapLabel", () => {
  it("maps label fields", () => {
    expect(mapLabel({ name: "security", color: "red" })).toMatchObject({
      name: "security",
      color: "red",
    });
  });
});

// ── Commit/review shaping (#4706) ────────────────────────
//
// Fixtures are the real REST payload for merged PR #3250 — the reproduction
// the issue cites, where the unshaped REST commit made the backfill script's
// `findHumanCommitIndex` fabricate a `humanCommit`.

describe("splitCommitMessage", () => {
  it("splits a real conventional commit on the first blank line", () => {
    const { messageHeadline, messageBody } = splitCommitMessage(
      "refactor(hospitality): one deposit-decision module for the Booking Widget\n" +
        "\n" +
        "Two of the four deposit-decision sites duplicated effectiveDepositPolicy's\n" +
        "rules ad hoc.\n" +
        "\n" +
        "Closes #3236"
    );

    expect(messageHeadline).toBe(
      "refactor(hospitality): one deposit-decision module for the Booking Widget"
    );
    expect(messageBody).toBe(
      "Two of the four deposit-decision sites duplicated effectiveDepositPolicy's\n" +
        "rules ad hoc.\n" +
        "\n" +
        "Closes #3236"
    );
  });

  it("keeps a subject-only message entirely in the headline, with an empty body", () => {
    expect(splitCommitMessage("fix: one-liner")).toEqual({
      messageHeadline: "fix: one-liner",
      messageBody: "",
    });
  });

  it("folds a multi-line first paragraph into a single headline", () => {
    expect(splitCommitMessage("fix: wrapped\nsubject line\n\nbody")).toEqual({
      messageHeadline: "fix: wrapped subject line",
      messageBody: "body",
    });
  });

  it("does not leak a blank-line run into the body", () => {
    expect(splitCommitMessage("fix: x\n\n\n\nbody\n").messageBody).toBe("body");
  });

  it("returns empty strings for a missing message rather than undefined", () => {
    expect(splitCommitMessage(undefined)).toEqual({ messageHeadline: "", messageBody: "" });
  });
});

describe("mapPrCommit", () => {
  const PR_3250_COMMIT = {
    sha: "9d60e0dbd6be59647def09d4ab42d920492f1c2d",
    commit: {
      author: {
        name: "Matt Butler",
        email: "mattwbutler@gmail.com",
        date: "2026-07-09T19:31:46Z",
      },
      committer: {
        name: "Matt Butler",
        email: "mattwbutler@gmail.com",
        date: "2026-07-09T19:35:03Z",
      },
      message:
        "refactor(hospitality): one deposit-decision module for the Booking Widget\n\nCloses #3236",
    },
    author: { login: "Matt-Butler" },
  };

  it("maps the raw REST commit onto the GraphQL field names callers read", () => {
    expect(mapPrCommit(PR_3250_COMMIT)).toEqual({
      oid: "9d60e0dbd6be59647def09d4ab42d920492f1c2d",
      messageHeadline: "refactor(hospitality): one deposit-decision module for the Booking Widget",
      messageBody: "Closes #3236",
      authoredDate: "2026-07-09T19:31:46Z",
      committedDate: "2026-07-09T19:35:03Z",
      authors: [{ login: "Matt-Butler", name: "Matt Butler", email: "mattwbutler@gmail.com" }],
    });
  });

  it("omits login rather than inventing one when REST cannot resolve the commit email", () => {
    const authors = mapPrCommit({
      sha: "abc",
      commit: {
        author: { name: "Claude", email: "noreply@anthropic.com", date: "2026-08-06T10:00:00Z" },
        message: "fix: unattributed",
      },
      author: null,
    }).authors as Record<string, unknown>[];

    expect(authors).toEqual([{ name: "Claude", email: "noreply@anthropic.com" }]);
    expect(authors[0]).not.toHaveProperty("login");
  });

  it("returns an empty authors array when REST supplies no author identity at all", () => {
    expect(mapPrCommit({ sha: "abc", commit: { message: "fix: x" } }).authors).toEqual([]);
  });
});

describe("mapPrReview", () => {
  it("maps REST review fields onto gh's --json reviews names", () => {
    expect(
      mapPrReview({
        id: 123,
        node_id: "PRR_kwDO",
        user: { login: "mattbutlerengineering" },
        body: "looks good",
        state: "APPROVED",
        submitted_at: "2026-07-09T20:00:00Z",
        author_association: "OWNER",
      })
    ).toEqual({
      id: "PRR_kwDO",
      author: { login: "mattbutlerengineering" },
      authorAssociation: "OWNER",
      body: "looks good",
      state: "APPROVED",
      submittedAt: "2026-07-09T20:00:00Z",
    });
  });

  it("keeps the reviewer's user type so consumers can tell bots apart", () => {
    const mapped = mapPrReview({ id: 1, state: "COMMENTED", user: { login: "x", type: "Bot" } });
    expect(mapped.author).toEqual({ login: "x", type: "Bot" });
  });

  it("keeps author undefined (never a fabricated login) for a ghost reviewer", () => {
    const mapped = mapPrReview({ id: 1, state: "COMMENTED", user: null });
    expect(mapped.author).toBeUndefined();
    expect(mapped.submittedAt).toBeUndefined();
  });
});

describe("mapWorkflowRun", () => {
  it("maps workflow run fields", () => {
    const mapped = mapWorkflowRun({
      id: 42,
      status: "completed",
      conclusion: "success",
      created_at: "2026-01-01T00:00:00Z",
      name: "CI",
      head_branch: "main",
      head_sha: "abc123",
      event: "schedule",
    });
    expect(mapped).toEqual({
      databaseId: 42,
      status: "completed",
      conclusion: "success",
      createdAt: "2026-01-01T00:00:00Z",
      name: "CI",
      headBranch: "main",
      headSha: "abc123",
      event: "schedule",
    });
  });

  // A caller that must tell a scheduled run from a `pull_request` one cannot
  // recover the trigger from any other field, so an unmapped `event` made this
  // transport behave differently from `gh` with no error
  // (scripts/scheduled-workflow-health.mjs).
  it("maps the trigger event, which no other field carries", () => {
    expect(mapWorkflowRun({ event: "pull_request" }).event).toBe("pull_request");
    expect(mapWorkflowRun({}).event).toBeUndefined();
  });
});
