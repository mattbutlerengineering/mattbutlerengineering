/**
 * SSRF-guarded page fetcher (Brand Match). https only; every hop's DNS answer
 * is checked against private/loopback/link-local/metadata ranges and the
 * checked IP is pinned for the connection, so a rebinding resolver cannot swap
 * the address between check and connect. Resolver and transport are injected so
 * tests need no network.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { decodeAmpersands, headTags } from "./html-scan.js";

export type SafeFetchErrorCode = "blocked" | "timeout" | "too_large" | "bad_scheme" | "unreachable";

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    message?: string
  ) {
    super(message ?? code);
    this.name = "SafeFetchError";
  }
}

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: AsyncIterable<Uint8Array>;
}

export interface SafeFetchDeps {
  resolve: (host: string) => Promise<string[]>;
  /** Connects to `address` (already checked), sending SNI/Host for `url`. */
  request: (url: URL, opts: { address: string; signal: AbortSignal }) => Promise<RawResponse>;
  timeoutMs?: number;
  maxBodyBytes?: number;
}

export interface FetchedPage {
  finalUrl: string;
  html: string;
  stylesheets: { url: string; css: string }[];
}

const MAX_REDIRECTS = 3;
const MAX_STYLESHEETS = 5;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

function parseIPv4(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

function blockedV4(o: number[]): boolean {
  const [a, b, c] = o as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Expands an IPv6 literal to 8 groups, or null when malformed. */
function parseIPv6(input: string): number[] | null {
  let s = input.replace(/^\[|\]$/g, "").split("%")[0]!;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const v4 = parseIPv4(tail[1]!);
    if (!v4) return null;
    const hex = (v4[0]! << 8) | v4[1]!;
    const hex2 = (v4[2]! << 8) | v4[3]!;
    s = s.slice(0, -tail[1]!.length) + hex.toString(16) + ":" + hex2.toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...rest].map((g) =>
    /^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : NaN
  );
  return groups.length === 8 && groups.every((g) => !Number.isNaN(g)) ? groups : null;
}

/** True when the address must never be fetched. Unparseable input is blocked. */
function isBlockedAddress(addr: string): boolean {
  const kind = isIP(addr.replace(/^\[|\]$/g, ""));
  if (kind === 4) {
    const o = parseIPv4(addr);
    return !o || blockedV4(o);
  }
  if (kind === 6) {
    const g = parseIPv6(addr);
    if (!g) return true;
    const mappedPrefix = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
    if (mappedPrefix) {
      return blockedV4([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255]);
    }
    if (g.slice(0, 6).every((x) => x === 0)) return true; // ::/96 (::, ::1, IPv4-compatible)
    if (g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0) return true; // ::ffff:0:0:0/96
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
    if (g[0] === 0x2001 && g[1] === 0) return true; // 2001::/32 Teredo
    if (g[0] === 0x2002) return true; // 2002::/16 6to4
    if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g[0]! & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
    if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
    if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64
    return false;
  }
  return true;
}

function parseHttps(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError("bad_scheme", "invalid URL");
  }
  if (url.protocol !== "https:") throw new SafeFetchError("bad_scheme");
  if (url.username || url.password) throw new SafeFetchError("blocked", "userinfo not allowed");
  return url;
}

async function checkedAddress(url: URL, deps: SafeFetchDeps): Promise<string> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isBlockedAddress(host)) throw new SafeFetchError("blocked");
    return host;
  }
  let addrs: string[];
  try {
    addrs = await deps.resolve(host);
  } catch {
    throw new SafeFetchError("unreachable", "dns failure");
  }
  if (addrs.length === 0) throw new SafeFetchError("unreachable", "no address");
  if (addrs.some(isBlockedAddress)) throw new SafeFetchError("blocked");
  return addrs[0]!;
}

function destroyBody(body: AsyncIterable<Uint8Array>): void {
  (body as { destroy?: () => void }).destroy?.();
}

async function readCapped(body: AsyncIterable<Uint8Array>, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of body) {
    total += chunk.byteLength;
    if (total > max) {
      destroyBody(body);
      throw new SafeFetchError("too_large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function fetchText(
  start: string,
  deps: SafeFetchDeps,
  signal: AbortSignal,
  max: number
): Promise<{ finalUrl: URL; text: string }> {
  let url = parseHttps(start);
  for (let hop = 0; ; hop++) {
    const address = await checkedAddress(url, deps);
    const response = await deps.request(url, { address, signal });
    if (response.status >= 300 && response.status < 400 && response.headers.location) {
      destroyBody(response.body);
      if (hop >= MAX_REDIRECTS) throw new SafeFetchError("blocked", "too many redirects");
      try {
        url = parseHttps(new URL(response.headers.location, url).href);
      } catch (e) {
        if (e instanceof SafeFetchError && e.code === "bad_scheme") {
          throw new SafeFetchError("blocked", "redirect to a disallowed URL");
        }
        throw e;
      }
      continue;
    }
    if (response.status < 200 || response.status >= 300) {
      destroyBody(response.body);
      throw new SafeFetchError("unreachable", `status ${response.status}`);
    }
    return { finalUrl: url, text: await readCapped(response.body, max) };
  }
}

function stylesheetHrefs(html: string, base: URL): string[] {
  const out: string[] = [];
  for (const tag of headTags(html)) {
    if (!/^<link/i.test(tag)) continue;
    if (!/\brel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(tag)) continue;
    const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = decodeAmpersands(href?.[1] ?? href?.[2] ?? href?.[3] ?? "");
    if (!value) continue;
    if (URL.canParse(value, base)) out.push(new URL(value, base).href);
    if (out.length >= MAX_STYLESHEETS) break;
  }
  return out;
}

/** Wraps `run` so abort or timeout surfaces as a typed `timeout` error. */
async function withDeadline<T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl.abort();
      reject(new SafeFetchError("timeout"));
    }, ms);
  });
  try {
    return await Promise.race([run(ctl.signal), timeout]);
  } catch (e) {
    if (e instanceof SafeFetchError) throw e;
    throw new SafeFetchError(ctl.signal.aborted ? "timeout" : "unreachable");
  } finally {
    clearTimeout(timer);
    ctl.abort();
  }
}

export async function safeFetchPage(
  rawUrl: string,
  deps: SafeFetchDeps = defaultDeps
): Promise<FetchedPage> {
  const max = deps.maxBodyBytes ?? DEFAULT_MAX_BYTES;
  const ms = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // Validate the scheme before any network work.
  parseHttps(rawUrl);
  let page: Awaited<ReturnType<typeof fetchText>> | undefined;
  const stylesheets: FetchedPage["stylesheets"] = [];
  const read = async (signal: AbortSignal) => {
    page = await fetchText(rawUrl, deps, signal, max);
    for (const href of stylesheetHrefs(page.text, page.finalUrl)) {
      try {
        const css = await fetchText(href, deps, signal, max);
        stylesheets.push({ url: css.finalUrl.href, css: css.text });
      } catch (e) {
        if (signal.aborted) throw e;
        // A bad stylesheet never fails the page.
      }
    }
  };
  try {
    await withDeadline(ms, read);
  } catch (e) {
    // Out of time on a stylesheet: the page and the ones already read still stand.
    if (!page) throw e;
  }
  return { finalUrl: page!.finalUrl.href, html: page!.text, stylesheets: [...stylesheets] };
}

const defaultDeps: SafeFetchDeps = {
  resolve: async (host) => (await dnsLookup(host, { all: true })).map((r) => r.address),
  request: (url, { address, signal }) =>
    new Promise<RawResponse>((resolve, reject) => {
      const req = httpsRequest(
        url,
        {
          signal,
          servername: url.hostname,
          headers: { "user-agent": "MBE-BrandMatch/1.0", accept: "text/html,text/css,*/*;q=0.5" },
          // Pin the already-checked IP; never re-resolve at connect time.
          lookup: (_h, o, cb) => {
            const family = isIP(address);
            if ((o as { all?: boolean }).all) {
              (cb as (e: null, a: { address: string; family: number }[]) => void)(null, [
                { address, family },
              ]);
            } else {
              (cb as (e: null, a: string, f: number) => void)(null, address, family);
            }
          },
        },
        (res) => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === "string") headers[k] = v;
          }
          resolve({ status: res.statusCode ?? 0, headers, body: res });
        }
      );
      req.on("error", reject);
      req.end();
    }),
};
