import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isKnownGenPath } from "./gen-routes.js";
import edgeRouter from "./edge-router.js";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const ORIGIN = "https://mattbutlerengineering.com";

describe("isKnownGenPath", () => {
  it("knows every route the gen app declares", () => {
    const src = readFileSync(resolve(ROOT, "apps/gen/src/routes.tsx"), "utf8");
    expect(src).toMatch(/index:\s*true/);
    expect(isKnownGenPath("/gen")).toBe(true);
    expect(isKnownGenPath("/gen/")).toBe(true);
    const paths = [...src.matchAll(/path:\s*"([^"]+)"/g)].map((match) => match[1]);
    expect(paths).toContain("callback");
    expect(paths).toContain("s/:id");
    expect(paths).toContain("*");
    for (const path of paths) {
      if (path === "*") {
        expect(isKnownGenPath("/gen/does-not-exist")).toBe(false);
        continue;
      }
      const sample = path.includes(":") ? path.replace(/:[^/]+/g, "abc") : path;
      expect(isKnownGenPath(`/gen/${sample}`), path).toBe(true);
      expect(isKnownGenPath(`/gen/${sample}/`), path).toBe(true);
    }
  });

  it("matches the index and callback case-insensitively, and any shared-spec id", () => {
    expect(isKnownGenPath("/GEN")).toBe(true);
    expect(isKnownGenPath("/gen/Callback")).toBe(true);
    expect(isKnownGenPath("/gen/S/AbC-123")).toBe(true);
  });

  it("rejects unknown paths and panel names, including a trailing slash", () => {
    for (const path of [
      "/gen/does-not-exist",
      "/gen/does-not-exist/",
      "/gen/history",
      "/gen/templates",
      "/gen/settings",
      "/gen/s",
      "/gen/s/",
      "/gen/s/abc/extra",
      "/gen/s/abc/extra/",
    ]) {
      expect(isKnownGenPath(path), path).toBe(false);
    }
  });
});

class PassthroughHTMLRewriter {
  on() {
    return this;
  }
  transform(response) {
    return response;
  }
}

describe("edge router gen status", () => {
  vi.stubGlobal("HTMLRewriter", PassthroughHTMLRewriter);

  const html = (body) =>
    new Response(body, { status: 200, headers: { "Content-Type": "text/html" } });
  const envWith = (response) => ({
    GEN: { fetch: vi.fn(async () => response) },
    MARKETING: { fetch: vi.fn(async () => html("<html>m</html>")) },
    HOSPITALITY: { fetch: vi.fn(async () => html("<html>h</html>")) },
    RIALTO: { fetch: vi.fn(async () => html("<html>r</html>")) },
  });
  const get = (path, env) => edgeRouter.fetch(new Request(`${ORIGIN}${path}`), env);

  it("answers an unknown page with 404 and the SPA HTML", async () => {
    for (const path of ["/gen/does-not-exist", "/gen/history", "/gen/templates", "/gen/settings"]) {
      const res = await get(path, envWith(html("<html>SPA</html>")));
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain("SPA");
    }
  });

  it("keeps 200 for every gen sitemap URL (#15759)", async () => {
    const xml = readFileSync(resolve(ROOT, "apps/marketing/public/sitemap.xml"), "utf8");
    const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)]
      .map((m) => new URL(m[1]).pathname)
      .filter((p) => p === "/gen" || p.startsWith("/gen/"));
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) {
      const res = await get(p, envWith(html("<html>SPA</html>")));
      expect(res.status, p).toBe(200);
    }
  });

  it("keeps 200 for the playground, callback, and shared spec, including case and the slash index", async () => {
    for (const path of [
      "/gen",
      "/gen/",
      "/gen/callback",
      "/gen/callback/",
      "/gen/Callback",
      "/gen/s/abc",
      "/gen/s/abc/",
      "/gen/S/AbC",
    ]) {
      const res = await get(path, envWith(html("<html>SPA</html>")));
      expect(res.status, path).toBe(200);
    }
  });

  it("does not turn non-HTML assets into 404", async () => {
    const asset = new Response("body{}", {
      status: 200,
      headers: { "Content-Type": "text/css" },
    });
    const res = await get("/gen/assets/app.css", envWith(asset));
    expect(res.status).toBe(200);
  });

  it("leaves other apps alone", async () => {
    const env = envWith(html("<html>SPA</html>"));
    const res = await get("/hospitality/", env);
    expect(res.status).toBe(200);
  });
});
