import { describe, expect, it, vi, type Mock } from "vitest";
import {
  safeFetchPage,
  SafeFetchError,
  type SafeFetchDeps,
  type RawResponse,
} from "./safe-fetch.js";

const enc = new TextEncoder();

function res(status: number, body = "", headers: Record<string, string> = {}): RawResponse {
  return {
    status,
    headers,
    body: (async function* () {
      yield enc.encode(body);
    })(),
  };
}

function deps(
  dns: Record<string, string[]>,
  pages: Record<string, RawResponse | (() => RawResponse)>,
  extra: Pick<SafeFetchDeps, "timeoutMs" | "maxBodyBytes"> = {}
): SafeFetchDeps & { request: Mock<SafeFetchDeps["request"]> } {
  const request = vi.fn<SafeFetchDeps["request"]>(async (url) => {
    const p = pages[url.href];
    if (!p) throw new Error(`unexpected ${url.href}`);
    return typeof p === "function" ? p() : p;
  });
  return {
    resolve: async (host: string) => {
      const a = dns[host];
      if (!a) throw new Error("ENOTFOUND");
      return a;
    },
    request,
    ...extra,
  };
}

const PUB = { "example.com": ["93.184.216.34"] };

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof SafeFetchError) return e.code;
    throw e;
  }
  return "no-error";
}

// The slow versions took 2 s to over a minute on these inputs, the fast one under 0.6 s. CI runs
// this with coverage on a shared machine, where the fast one has taken 2.7 s.
const QUICK_MS = process.env.CI ? 10_000 : 1500;
const QUICK_TIMEOUT_MS = 60_000;

describe("safeFetchPage", () => {
  it("fetches a public https page", async () => {
    const d = deps(PUB, { "https://example.com/": res(200, "<html>hi</html>") });
    const out = await safeFetchPage("https://example.com/", d);
    expect(out.html).toBe("<html>hi</html>");
    expect(out.finalUrl).toBe("https://example.com/");
    expect(out.stylesheets).toEqual([]);
  });

  it("rejects http as bad_scheme", async () => {
    expect(await code(safeFetchPage("http://example.com/", deps(PUB, {})))).toBe("bad_scheme");
  });

  it("rejects garbage as bad_scheme", async () => {
    expect(await code(safeFetchPage("not a url", deps(PUB, {})))).toBe("bad_scheme");
  });

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "192.168.1.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "::127.0.0.1",
    "::169.254.169.254",
    "::ffff:0:10.0.0.1",
    "fec0::1",
    "2002:7f00:1::",
    "2001:0:4136:e378:8000:63bf:3fff:fdd2",
    "100::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:10.0.0.1",
    "::ffff:7f00:1",
  ])("blocks hostname resolving to %s", async (ip) => {
    const d = deps({ "evil.test": [ip] }, {});
    expect(await code(safeFetchPage("https://evil.test/", d))).toBe("blocked");
    expect(d.request).not.toHaveBeenCalled();
  });

  it("blocks when any resolved address is private", async () => {
    const d = deps({ "evil.test": ["93.184.216.34", "10.0.0.1"] }, {});
    expect(await code(safeFetchPage("https://evil.test/", d))).toBe("blocked");
  });

  it("blocks IP literals without calling DNS", async () => {
    const d = deps({}, {});
    expect(await code(safeFetchPage("https://127.0.0.1/", d))).toBe("blocked");
    expect(await code(safeFetchPage("https://[::1]/", d))).toBe("blocked");
  });

  it("blocks userinfo URLs", async () => {
    expect(await code(safeFetchPage("https://a@127.0.0.1/", deps({}, {})))).toBe("blocked");
    expect(await code(safeFetchPage("https://a:b@example.com/", deps(PUB, {})))).toBe("blocked");
  });

  it("allows a public IPv6 / public IPv4 address", async () => {
    const d = deps({ "v6.test": ["2606:4700::1111"] }, { "https://v6.test/": res(200, "ok") });
    expect((await safeFetchPage("https://v6.test/", d)).html).toBe("ok");
  });

  it("pins the checked IP for the connection", async () => {
    const d = deps(PUB, { "https://example.com/": res(200, "ok") });
    await safeFetchPage("https://example.com/", d);
    expect(d.request.mock.calls[0]![1]).toMatchObject({ address: "93.184.216.34" });
  });

  it("follows redirects and re-checks every hop", async () => {
    const d = deps(
      { ...PUB, "evil.test": ["10.0.0.5"] },
      {
        "https://example.com/": res(302, "", { location: "https://evil.test/x" }),
      }
    );
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("blocked");
  });

  it("blocks a redirect to http", async () => {
    const d = deps(PUB, {
      "https://example.com/": res(301, "", { location: "http://example.com/" }),
    });
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("blocked");
  });

  it("follows up to 3 redirects, relative locations included", async () => {
    const d = deps(PUB, {
      "https://example.com/a": res(302, "", { location: "/b" }),
      "https://example.com/b": res(302, "", { location: "/c" }),
      "https://example.com/c": res(302, "", { location: "/d" }),
      "https://example.com/d": res(200, "end"),
    });
    const out = await safeFetchPage("https://example.com/a", d);
    expect(out.html).toBe("end");
    expect(out.finalUrl).toBe("https://example.com/d");
  });

  it("blocks a fourth redirect", async () => {
    const d = deps(PUB, {
      "https://example.com/a": res(302, "", { location: "/b" }),
      "https://example.com/b": res(302, "", { location: "/c" }),
      "https://example.com/c": res(302, "", { location: "/d" }),
      "https://example.com/d": res(302, "", { location: "/e" }),
      "https://example.com/e": res(200, "end"),
    });
    expect(await code(safeFetchPage("https://example.com/a", d))).toBe("blocked");
  });

  it("aborts a body over the cap as too_large", async () => {
    const big = (): RawResponse => ({
      status: 200,
      headers: {},
      body: (async function* () {
        yield new Uint8Array(1024);
        yield new Uint8Array(1024);
      })(),
    });
    const d = deps(PUB, { "https://example.com/": big }, { maxBodyBytes: 1500 });
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("too_large");
  });

  it("maps a slow-drip response to timeout", async () => {
    const slow = (): RawResponse => ({
      status: 200,
      headers: {},
      body: (async function* () {
        await new Promise<void>(() => undefined); // never drips
        yield enc.encode("late");
      })(),
    });
    const d = deps(PUB, { "https://example.com/": slow }, { timeoutMs: 30 });
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("timeout");
  });

  it("maps connection failures to unreachable", async () => {
    const d = deps({}, {});
    expect(await code(safeFetchPage("https://nowhere.test/", d))).toBe("unreachable");
  });

  it("maps non-2xx to unreachable", async () => {
    const d = deps(PUB, { "https://example.com/": res(500, "x") });
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("unreachable");
  });

  it("fetches linked stylesheets (max 5) through the same guard", async () => {
    const links = Array.from(
      { length: 7 },
      (_, i) => `<link rel="stylesheet" href="/s${i}.css">`
    ).join("");
    const pages: Record<string, RawResponse> = {
      "https://example.com/": res(200, `<html><head>${links}</head></html>`),
    };
    for (let i = 0; i < 7; i++) pages[`https://example.com/s${i}.css`] = res(200, `.a${i}{}`);
    const out = await safeFetchPage("https://example.com/", deps(PUB, pages));
    expect(out.stylesheets).toHaveLength(5);
    expect(out.stylesheets[0]).toEqual({ url: "https://example.com/s0.css", css: ".a0{}" });
  });

  it("skips a stylesheet on a private host but still returns the page", async () => {
    const d = deps(
      { ...PUB, "int.test": ["10.0.0.9"] },
      {
        "https://example.com/": res(
          200,
          '<link href="https://int.test/a.css" rel="stylesheet"><link rel="stylesheet" href="/ok.css">'
        ),
        "https://example.com/ok.css": res(200, "ok{}"),
      }
    );
    const out = await safeFetchPage("https://example.com/", d);
    expect(out.stylesheets.map((s) => s.url)).toEqual(["https://example.com/ok.css"]);
  });

  it("keeps the page and what did load when a stylesheet is slow (#14632)", async () => {
    const never = (): RawResponse => ({
      status: 200,
      headers: {},
      body: (async function* () {
        await new Promise<void>(() => undefined);
        yield enc.encode("late");
      })(),
    });
    const d = deps(
      PUB,
      {
        "https://example.com/": res(
          200,
          '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/slow.css">'
        ),
        "https://example.com/a.css": res(200, ".a{}"),
        "https://example.com/slow.css": never,
      },
      { timeoutMs: 30 }
    );
    const out = await safeFetchPage("https://example.com/", d);
    expect(out.html).toContain("slow.css");
    expect(out.stylesheets.map((s) => s.css)).toEqual([".a{}"]);
  });

  it("reads an escaped & in a stylesheet address (#14633)", async () => {
    const d = deps(PUB, {
      "https://example.com/": res(200, '<link rel="stylesheet" href="/s.css?a=1&amp;b=2">'),
      "https://example.com/s.css?a=1&b=2": res(200, ".a{}"),
    });
    const out = await safeFetchPage("https://example.com/", d);
    expect(out.stylesheets.map((s) => s.css)).toEqual([".a{}"]);
  });

  it.each(["<link ", '<link rel="', "rel=", "href=a "])(
    "looks for stylesheets quickly in a page of repeated %j (#14634)",
    async (part) => {
      const text = part.repeat(200_000 / part.length);
      const full = `<link ${text.replace(/[<>]/g, " ").slice(0, 1900)}>`.repeat(300);
      const page = res(200, `${text}<link ${text}>${full}`);
      const start = performance.now();
      await safeFetchPage("https://example.com/", deps(PUB, { "https://example.com/": page }));
      expect(performance.now() - start).toBeLessThan(QUICK_MS);
    },
    QUICK_TIMEOUT_MS
  );

  it("skips an oversized stylesheet", async () => {
    const d = deps(
      PUB,
      {
        "https://example.com/": res(200, '<link rel="stylesheet" href="/big.css">'),
        "https://example.com/big.css": res(200, "x".repeat(100)),
      },
      { maxBodyBytes: 80 }
    );
    // page is 40 bytes (<80), stylesheet 100 bytes (>80) -> skipped
    const out = await safeFetchPage("https://example.com/", d);
    expect(out.stylesheets).toEqual([]);
  });

  it("destroys unconsumed body on 302 redirect", async () => {
    const destroy = vi.fn();
    const redirectBody = Object.assign(
      (async function* () {
        yield enc.encode("redirect");
      })(),
      { destroy }
    );
    const d = deps(PUB, {
      "https://example.com/a": { status: 302, headers: { location: "/b" }, body: redirectBody },
      "https://example.com/b": res(200, "ok"),
    });
    const out = await safeFetchPage("https://example.com/a", d);
    expect(out.html).toBe("ok");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("destroys unconsumed body on non-2xx response", async () => {
    const destroy = vi.fn();
    const errBody = Object.assign(
      (async function* () {
        yield enc.encode("boom");
      })(),
      { destroy }
    );
    const d = deps(PUB, {
      "https://example.com/": { status: 500, headers: {}, body: errBody },
    });
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("unreachable");
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("destroys body and aborts signal on too_large", async () => {
    const destroy = vi.fn();
    let seenSignal: AbortSignal | undefined;
    const bigBody = Object.assign(
      (async function* () {
        yield new Uint8Array(1024);
        yield new Uint8Array(1024);
      })(),
      { destroy }
    );
    const d: SafeFetchDeps = {
      resolve: async () => ["93.184.216.34"],
      request: async (_url, { signal }) => {
        seenSignal = signal;
        return { status: 200, headers: {}, body: bigBody };
      },
      maxBodyBytes: 1500,
    };
    expect(await code(safeFetchPage("https://example.com/", d))).toBe("too_large");
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(seenSignal?.aborted).toBe(true);
  });
});
