import { describe, it, expect, vi } from "vitest";
import {
  issueList,
  issueView,
  issueCreate,
  issueComment,
  issueReopen,
  issueClose,
  issueEdit,
} from "./rest-issue-ops.js";
import { parseArgs } from "./rest-args.js";
import type { RestContext } from "./rest-http.js";
import type { SyncHttp } from "./sync-http.js";

function makeCtx(http: SyncHttp): RestContext {
  return { token: "t", owner: "owner", repo: "repo", http };
}

describe("issueList", () => {
  it("filters out pull requests and maps fields", () => {
    const http = vi.fn().mockReturnValue({
      status: 200,
      body: JSON.stringify([
        { number: 1, title: "issue", state: "open", labels: [], created_at: "2026-01-01" },
        { number: 2, title: "a pr", state: "open", pull_request: {} },
      ]),
    });
    const result = issueList(
      makeCtx(http),
      parseArgs(["--state", "open", "--json", "number,title"])
    );
    expect(result).toEqual([expect.objectContaining({ number: 1, title: "issue", state: "OPEN" })]);
  });

  it("keeps paginating past PR-heavy pages to satisfy --limit with real issues (#4244)", () => {
    const http = vi
      .fn()
      .mockReturnValueOnce({
        status: 200,
        body: JSON.stringify(
          Array.from({ length: 100 }, (_, i) => ({
            number: i,
            title: `pr ${i}`,
            state: "open",
            pull_request: {},
          }))
        ),
      })
      .mockReturnValueOnce({
        status: 200,
        body: JSON.stringify([
          { number: 200, title: "real issue", state: "open", labels: [], created_at: "2026-01-01" },
        ]),
      });
    const result = issueList(makeCtx(http), parseArgs(["--state", "all", "--limit", "1"]));
    expect(result).toEqual([expect.objectContaining({ number: 200, title: "real issue" })]);
    expect(http).toHaveBeenCalledTimes(2);
  });

  it("uses the Search API for free-text --search terms", () => {
    const http = vi.fn().mockReturnValue({
      status: 200,
      body: JSON.stringify({ items: [{ number: 3, title: "found", state: "closed" }] }),
    });
    const result = issueList(
      makeCtx(http),
      parseArgs(["--state", "closed", "--limit", "5", "--search", "sentry in:title"])
    );
    expect(result).toEqual([expect.objectContaining({ number: 3, state: "CLOSED" })]);
    expect(http.mock.calls[0]![0].url).toContain("/search/issues?q=");
  });
});

describe("issueList --search without the Search API (#6445)", () => {
  const body = (items: unknown[]) => ({ status: 200, body: JSON.stringify(items) });

  it("answers label OR + created qualifiers from repo-scoped /issues, never /search", () => {
    const http = vi.fn((req: { url: string }) => {
      if (req.url.includes("labels=audit")) {
        return body([
          {
            number: 1,
            title: "a",
            state: "closed",
            labels: [{ name: "audit" }],
            created_at: "2026-10-05T00:00:00Z",
            updated_at: "2026-10-06T00:00:00Z",
          },
          {
            number: 2,
            title: "old",
            state: "closed",
            labels: [{ name: "audit" }],
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-10-06T00:00:00Z",
          },
          {
            number: 3,
            title: "pr",
            state: "closed",
            labels: [{ name: "audit" }],
            pull_request: {},
            created_at: "2026-10-05T00:00:00Z",
            updated_at: "2026-10-06T00:00:00Z",
          },
        ]);
      }
      return body([
        {
          number: 4,
          title: "b",
          state: "closed",
          labels: [{ name: "sentry" }],
          created_at: "2026-10-07T00:00:00Z",
          updated_at: "2026-10-07T00:00:00Z",
        },
      ]);
    });
    const result = issueList(
      makeCtx(http as unknown as SyncHttp),
      parseArgs([
        "--state",
        "all",
        "--search",
        "label:audit,sentry created:>=2026-10-01",
        "--limit",
        "50",
      ])
    );
    expect(result.map((r) => (r as { number: number }).number).sort()).toEqual([1, 4]);
    for (const call of http.mock.calls) expect(call[0].url).not.toContain("/search/");
  });

  it("keeps later OR-members when the first member alone exceeds --limit", () => {
    const mk = (n: number, label: string, updated: string) => ({
      number: n,
      title: "t",
      state: "closed",
      labels: [{ name: label }],
      updated_at: updated,
    });
    const http = vi.fn((req: { url: string }) =>
      req.url.includes("labels=audit")
        ? body([
            mk(1, "audit", "2026-10-01T00:00:00Z"),
            mk(2, "audit", "2026-10-01T00:00:00Z"),
            mk(3, "audit", "2026-10-01T00:00:00Z"),
          ])
        : body([mk(4, "sentry", "2026-10-09T00:00:00Z")])
    );
    const result = issueList(
      makeCtx(http as unknown as SyncHttp),
      parseArgs(["--state", "closed", "--search", "label:audit,sentry", "--limit", "3"])
    );
    const numbers = result.map((r) => (r as { number: number }).number);
    expect(numbers).toContain(4);
    expect(numbers).toHaveLength(3);
  });

  // #15574: the caller splits a busy week into date ranges, and a cloud session
  // can only answer those from the repo list.
  it("answers a date range from the repo list, the last day included", () => {
    const createdOn = (number: number, created_at: string) => ({
      number,
      title: "t",
      state: "open",
      labels: [],
      created_at,
      updated_at: "2026-10-09T00:00:00Z",
    });
    const http = vi
      .fn()
      .mockReturnValue(
        body([
          createdOn(1, "2026-10-04T00:00:00Z"),
          createdOn(2, "2026-10-03T23:59:59Z"),
          createdOn(3, "2026-10-01T00:00:00Z"),
          createdOn(4, "2026-09-30T23:59:59Z"),
        ])
      );
    const result = issueList(
      makeCtx(http),
      parseArgs(["--state", "all", "--search", "created:2026-10-01..2026-10-03", "--limit", "200"])
    ) as { number: number }[];
    expect(result.map((i) => i.number)).toEqual([2, 3]);
    expect(http.mock.calls[0]?.[0].url).toContain("/issues?");
  });

  // An update puts an issue first in the list, which moves every other one down.
  it("counts each issue once, and all of them, when one is updated between pages", () => {
    const row = (number: number, updated_at: string) => ({
      number,
      title: "t",
      state: "open",
      labels: [],
      created_at: "2026-10-02T00:00:00Z",
      updated_at,
    });
    const before = Array.from({ length: 101 }, (_, i) => row(101 - i, "2026-10-03T00:00:00Z"));
    const updated = [row(1, "2026-10-04T00:00:00Z"), ...before.slice(0, 100)];
    let requests = 0;
    const http = vi.fn(({ url }: { url: string }) => {
      const list = requests++ === 0 ? before : updated;
      const page = Number(new URL(url).searchParams.get("page"));
      return body(list.slice((page - 1) * 100, page * 100));
    });
    const result = issueList(
      makeCtx(http),
      parseArgs(["--state", "all", "--search", "created:2026-10-01..2026-10-07", "--limit", "500"])
    ) as { number: number }[];
    expect(result.map((i) => i.number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 101 }, (_, i) => i + 1)
    );
  });

  it("stops paging once items are older than the date cutoff", () => {
    const page = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      title: "t",
      state: "closed",
      labels: [],
      created_at: "2026-10-05T00:00:00Z",
      closed_at: "2026-10-05T00:00:00Z",
      updated_at: i < 50 ? "2026-10-05T00:00:00Z" : "2026-09-01T00:00:00Z",
    }));
    const http = vi.fn().mockReturnValue(body(page));
    const result = issueList(
      makeCtx(http),
      parseArgs(["--state", "closed", "--search", "closed:>=2026-10-01", "--limit", "200"])
    );
    expect(result).toHaveLength(50);
    expect(http).toHaveBeenCalledTimes(1);
  });
});

describe("issueView", () => {
  it("returns the mapped issue when no extra fields requested", () => {
    const http = vi.fn().mockReturnValue({
      status: 200,
      body: JSON.stringify({ number: 5, title: "x", state: "open" }),
    });
    const result = issueView(makeCtx(http), 5, parseArgs(["--json", "title"]));
    expect(result).toMatchObject({ number: 5, title: "x" });
  });

  it("returns just the comments array for --json comments --jq .comments", () => {
    const http = vi
      .fn()
      .mockReturnValueOnce({ status: 200, body: JSON.stringify({ number: 5, title: "x" }) })
      .mockReturnValueOnce({ status: 200, body: JSON.stringify([{ body: "hi" }]) });
    const result = issueView(
      makeCtx(http),
      5,
      parseArgs(["--json", "comments", "--jq", ".comments"])
    );
    expect(result).toEqual([{ body: "hi" }]);
  });

  it("merges comments into the issue object when --jq is absent", () => {
    const http = vi
      .fn()
      .mockReturnValueOnce({ status: 200, body: JSON.stringify({ number: 5, title: "x" }) })
      .mockReturnValueOnce({ status: 200, body: JSON.stringify([{ body: "hi" }]) });
    const result = issueView(makeCtx(http), 5, parseArgs(["--json", "comments"]));
    expect(result).toMatchObject({ number: 5, comments: [{ body: "hi" }] });
  });

  // #6211 carries 1197 comments. Capping the fetch at 100 returned GitHub's
  // OLDEST page (2026-10-13..10-19, six weeks stale), so every
  // heartbeat-signature routine read `dark` in routine-liveness.mjs from a
  // Claude Code Remote session while the Actions run saw all 13 alive. gh's
  // GraphQL `--json comments` returns every comment, so REST must too.
  it("returns every comment past the first page, not just the oldest 100", () => {
    const page = (from: number, n: number) =>
      JSON.stringify(Array.from({ length: n }, (_, i) => ({ body: `c${from + i}` })));
    const http = vi
      .fn()
      .mockReturnValueOnce({ status: 200, body: JSON.stringify({ number: 6211, title: "x" }) })
      .mockReturnValueOnce({ status: 200, body: page(0, 100) })
      .mockReturnValueOnce({ status: 200, body: page(100, 100) })
      .mockReturnValueOnce({ status: 200, body: page(200, 50) });
    const result = issueView(
      makeCtx(http),
      6211,
      parseArgs(["--json", "comments", "--jq", ".comments"])
    ) as Array<{ body: string }>;
    expect(result).toHaveLength(250);
    expect(result[249]).toEqual({ body: "c249" });
  });
});

describe("issueCreate", () => {
  it("posts title/body/labels and returns the created issue URL", () => {
    const http = vi.fn().mockReturnValue({
      status: 201,
      body: JSON.stringify({ html_url: "https://github.com/owner/repo/issues/99" }),
    });
    const url = issueCreate(
      makeCtx(http),
      parseArgs(["--title", "t", "--body", "b", "--label", "audit", "--label", "ready"])
    );
    expect(url).toBe("https://github.com/owner/repo/issues/99");
    const [{ method, body }] = http.mock.calls[0]!;
    expect(method).toBe("POST");
    expect(JSON.parse(body)).toEqual({ title: "t", body: "b", labels: ["audit", "ready"] });
  });
});

describe("issueComment / issueReopen / issueClose", () => {
  it("issueComment posts a comment body", () => {
    const http = vi.fn().mockReturnValue({ status: 201, body: "{}" });
    issueComment(makeCtx(http), 7, "hello");
    expect(http.mock.calls[0]![0].url).toContain("/issues/7/comments");
    expect(JSON.parse(http.mock.calls[0]![0].body)).toEqual({ body: "hello" });
  });

  it("issueReopen patches state to open", () => {
    const http = vi.fn().mockReturnValue({ status: 200, body: "{}" });
    issueReopen(makeCtx(http), 3);
    expect(http.mock.calls[0]![0].method).toBe("PATCH");
    expect(JSON.parse(http.mock.calls[0]![0].body)).toEqual({ state: "open" });
  });

  it("issueClose posts a comment first when --comment is given, then closes", () => {
    const http = vi.fn().mockReturnValue({ status: 200, body: "{}" });
    issueClose(makeCtx(http), 9, parseArgs(["--comment", "done"]));
    expect(http).toHaveBeenCalledTimes(2);
    expect(http.mock.calls[0]![0].url).toContain("/comments");
    expect(JSON.parse(http.mock.calls[1]![0].body)).toEqual({ state: "closed" });
  });
});

describe("issueEdit (label add/remove)", () => {
  it("batches adds into one POST and issues one DELETE per removal", () => {
    const http = vi.fn().mockReturnValue({ status: 200, body: "{}" });
    issueEdit(
      makeCtx(http),
      10,
      parseArgs([
        "--add-label",
        "has-pr",
        "--remove-label",
        "in-progress",
        "--remove-label",
        "ready",
      ])
    );
    expect(http).toHaveBeenCalledTimes(3);
    expect(http.mock.calls[0]![0].method).toBe("POST");
    expect(JSON.parse(http.mock.calls[0]![0].body)).toEqual({ labels: ["has-pr"] });
    expect(http.mock.calls[1]![0].method).toBe("DELETE");
    expect(http.mock.calls[1]![0].url).toContain("/labels/in-progress");
    expect(http.mock.calls[2]![0].url).toContain("/labels/ready");
  });

  it("tolerates a 404 when removing a label that was never applied", () => {
    const http = vi.fn().mockReturnValue({ status: 404, body: "{}" });
    expect(() => issueEdit(makeCtx(http), 2, parseArgs(["--remove-label", "ready"]))).not.toThrow();
  });
});
