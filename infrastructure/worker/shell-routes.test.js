import { describe, expect, it, vi } from "vitest";
import {
  applyShell,
  composeShellDocument,
  shellModeFor,
  shellToggleResponse,
} from "./shell-routes.js";

const url = (s) => new URL(s, "https://mattbutlerengineering.com");
const req = (headers = {}, method = "GET") =>
  new Request(url("/"), { method, headers: { Accept: "text/html", ...headers } });

describe("shellModeFor", () => {
  it("is off unless the visitor opted in", () => {
    expect(shellModeFor(req(), {})).toBe(false);
    expect(shellModeFor(req({ Cookie: "a=1; mbe-shell=on" }), {})).toBe(true);
  });

  it("can be turned on or off for everyone by the SHELL_MODE var", () => {
    expect(shellModeFor(req(), { SHELL_MODE: "on" })).toBe(true);
    expect(shellModeFor(req({ Cookie: "mbe-shell=off" }), { SHELL_MODE: "on" })).toBe(false);
    expect(shellModeFor(req({ Cookie: "mbe-shell=on" }), { SHELL_MODE: "off" })).toBe(false);
  });

  it("applies to documents only", () => {
    expect(shellModeFor(req({ Accept: "*/*" }), { SHELL_MODE: "on" })).toBe(false);
    expect(shellModeFor(req({}, "POST"), { SHELL_MODE: "on" })).toBe(false);
  });
});

describe("shellToggleResponse", () => {
  it("sets the cookie and redirects to the same page without the switch", () => {
    const res = shellToggleResponse(url("/gen/?mbe-shell=on&a=1"));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/gen/?a=1");
    expect(res.headers.get("Set-Cookie")).toMatch(/^mbe-shell=on; Path=\/; Max-Age=\d+/);
  });

  it.each(["//evil.example/x", "/\\evil.example/x", "///evil.example"])(
    "never redirects off the site for %s",
    (path) => {
      const res = shellToggleResponse(
        new URL(`https://mattbutlerengineering.com${path}?mbe-shell=on`)
      );
      expect(res.headers.get("Location")).toMatch(/^\/(?![/\\])/);
    }
  );

  it("ignores any other value", () => {
    expect(shellToggleResponse(url("/?mbe-shell=maybe"))).toBeNull();
    expect(shellToggleResponse(url("/"))).toBeNull();
  });
});

describe("composeShellDocument", () => {
  const app = `<!doctype html><html lang="en"><head>
<title>Venue page</title><meta property="og:title" content="Venue page">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans">
<link rel="stylesheet" crossorigin href="/hospitality/assets/index.css">
<link rel="modulepreload" href="/hospitality/assets/vendor.js">
<script type="module" crossorigin src="/hospitality/assets/index.js"></script>
<script>fontSwap()</script>
</head><body><div id="root">loading</div></body></html>`;
  const shell = `<!doctype html><html><head><title>Shell</title>
<script>globalThis.__zod_globalConfig = { jitless: true };</script>
<script type="module" crossorigin src="/_shell/assets/index.js" integrity="sha384-x"></script>
<link rel="stylesheet" crossorigin href="/_shell/assets/index.css">
</head><body><div id="mbe-nav-home" hidden></div><div id="mbe-app"></div></body></html>`;
  const out = composeShellDocument(app, shell);

  it("keeps the app page's metadata, fonts and inline scripts", () => {
    expect(out).toContain("<title>Venue page</title>");
    expect(out).toContain('property="og:title"');
    expect(out).toContain("fonts.googleapis.com");
    expect(out).toContain("fontSwap()");
  });

  it("swaps the app's own code and body for the shell's", () => {
    expect(out).not.toContain("/hospitality/assets/");
    expect(out).not.toContain("loading");
    expect(out).toContain('src="/_shell/assets/index.js" integrity="sha384-x"');
    expect(out).toContain('href="/_shell/assets/index.css"');
    expect(out).toContain("jitless: true");
    expect(out).toContain('<div id="mbe-app"></div>');
    expect(out).not.toContain("<title>Shell</title>");
  });

  it("strips the app's code whatever the letter case or spacing of its tags", () => {
    const loud = app
      .replace('<script type="module"', '<SCRIPT TYPE="module"')
      .replace('index.js"></script>', 'index.js"></SCRIPT >');
    expect(loud).not.toBe(app);
    expect(composeShellDocument(loud, shell)).not.toContain("/hospitality/assets/index.js");
  });

  it("leaves no module script behind when removing one forms another", () => {
    const nested = app.replace(
      "</head>",
      '<scr<script type="module"></script>ipt type="module" src="/x.js"></script></head>'
    );
    expect(composeShellDocument(nested, shell)).not.toContain('src="/x.js"');
  });

  it("returns null when the shell page is not a shell page", () => {
    expect(composeShellDocument(app, "<html><head></head><body>oops</body></html>")).toBeNull();
  });
});

describe("applyShell", () => {
  const page = (body) => new Response(body, { headers: { "Content-Type": "text/html" } });
  const appHtml = "<html><head></head><body>app</body></html>";
  const shellHtml = '<html><head></head><body><div id="mbe-app"></div></body></html>';
  const env = (fetch) => ({ SHELL: { fetch } });

  it("composes the two pages and keeps the status", async () => {
    const res = await applyShell(
      new Response(appHtml, { status: 404, headers: { "Content-Type": "text/html" } }),
      env(async () => page(shellHtml))
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("mbe-app");
  });

  it.each([
    ["errors", async () => Promise.reject(new Error("down"))],
    ["answers 500", async () => new Response("no", { status: 500 })],
  ])("serves the app's own page when the shell %s", async (_name, fetch) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await applyShell(page(appHtml), env(fetch));
    expect(await res.text()).toBe(appHtml);
  });

  it("leaves non-HTML and unbound environments alone", async () => {
    const js = new Response("x", { headers: { "Content-Type": "text/javascript" } });
    expect(
      await applyShell(
        js,
        env(async () => page(shellHtml))
      )
    ).toBe(js);
    const html = page(appHtml);
    expect(await applyShell(html, {})).toBe(html);
  });
});
