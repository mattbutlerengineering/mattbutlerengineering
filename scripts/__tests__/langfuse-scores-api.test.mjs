import { describe, expect, it } from "vitest";
import { fetchScores, SCORES_PATH } from "../lib/langfuse-scores-api.mjs";

const WIRE_PATH = ["", "api", "public", "v3", "scores"].join("/");
const TRACE = "a".repeat(32);

function okResponse(body) {
  return { ok: true, status: 200, json: async () => body };
}

describe("langfuse scores API (v3; the v2 list now returns 410)", () => {
  it("requests the v3 endpoint with name, window, subject fields, a page limit and Basic auth", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url: new URL(url), init });
      return okResponse({ data: [], meta: { limit: 100 } });
    };
    await fetchScores({
      baseUrl: "https://cloud.langfuse.com",
      publicKey: "pk",
      secretKey: "sk",
      name: "tool-error",
      fromTimestamp: "2026-12-16T00:00:00.000Z",
      fetchImpl,
    });
    expect(SCORES_PATH).toBe(WIRE_PATH);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(WIRE_PATH);
    expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
      name: "tool-error",
      fromTimestamp: "2026-12-16T00:00:00.000Z",
      fields: "subject",
      limit: "100",
    });
    expect(calls[0].init.headers.authorization).toBe(
      `Basic ${Buffer.from("pk:sk").toString("base64")}`
    );
  });

  it("maps subject ids to traceId and boolean values to 1/0, following the cursor", async () => {
    const pages = [
      {
        data: [
          { name: "user-feedback", value: false, subject: { kind: "trace", id: TRACE } },
          {
            name: "tool-error",
            value: 1,
            subject: { kind: "observation", id: "obs1", traceId: "b".repeat(32) },
          },
        ],
        meta: { limit: 100, cursor: "next" },
      },
      {
        data: [
          { name: "user-feedback", value: true, subject: { kind: "trace", id: "c".repeat(32) } },
        ],
        meta: { limit: 100 },
      },
    ];
    const cursors = [];
    const fetchImpl = async (url) => {
      cursors.push(new URL(url).searchParams.get("cursor"));
      return okResponse(pages.shift());
    };
    const scores = await fetchScores({
      baseUrl: "https://cloud.langfuse.com",
      publicKey: "pk",
      secretKey: "sk",
      name: "user-feedback",
      fromTimestamp: "t",
      fetchImpl,
    });
    expect(cursors).toEqual([null, "next"]);
    expect(scores).toEqual([
      { traceId: TRACE, name: "user-feedback", value: 0 },
      { traceId: "b".repeat(32), name: "tool-error", value: 1 },
      { traceId: "c".repeat(32), name: "user-feedback", value: 1 },
    ]);
  });

  it("drops scores attached to a session or experiment (no trace)", async () => {
    const fetchImpl = async () =>
      okResponse({
        data: [{ name: "tool-error", value: 1, subject: { kind: "session", id: "s" } }],
        meta: { limit: 100 },
      });
    const scores = await fetchScores({
      baseUrl: "https://x.test",
      publicKey: "p",
      secretKey: "s",
      name: "tool-error",
      fromTimestamp: "t",
      fetchImpl,
    });
    expect(scores).toEqual([]);
  });

  it("throws with the HTTP status on a non-ok response", async () => {
    const fetchImpl = async () => ({ ok: false, status: 410, json: async () => ({}) });
    await expect(
      fetchScores({
        baseUrl: "https://x.test",
        publicKey: "p",
        secretKey: "s",
        name: "tool-error",
        fromTimestamp: "t",
        fetchImpl,
      })
    ).rejects.toThrow("HTTP 410");
  });
});
