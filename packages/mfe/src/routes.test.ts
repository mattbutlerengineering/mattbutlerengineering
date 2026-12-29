import { describe, expect, it } from "vitest";
import { APPS, linkTarget, resolveApp } from "./routes.js";

describe("resolveApp", () => {
  it.each([
    ["/", "marketing"],
    ["/shipped/x", "marketing"],
    ["/hospitality", "hospitality"],
    ["/hospitality/floor", "hospitality"],
    ["/hospitalityx", "marketing"],
    ["/rialto/", "rialto"],
    ["/gen/s/1", "gen"],
  ])("%s belongs to %s", (path, id) => {
    expect(resolveApp(path).id).toBe(id);
  });

  it("serves each app's remote from under its own prefix", () => {
    expect(APPS.map((a) => a.entry)).toEqual([
      "/hospitality/mfe/remoteEntry.js",
      "/rialto/mfe/remoteEntry.js",
      "/gen/mfe/remoteEntry.js",
      "/mfe/remoteEntry.js",
    ]);
  });
});

describe("linkTarget", () => {
  const origin = "https://site.test";
  const link = { href: `${origin}/gen/?a=1#b`, target: "", download: false };
  const click = { button: 0, defaultPrevented: false, modified: false };

  it("returns the path of a plain same-origin page link", () => {
    expect(linkTarget(link, click, origin)).toBe("/gen/?a=1#b");
  });

  it.each([
    ["another origin", { href: "https://else.test/gen/" }, {}],
    ["a new tab", { target: "_blank" }, {}],
    ["a download", { download: true }, {}],
    ["the API", { href: `${origin}/api/v1/users` }, {}],
    ["a public endpoint", { href: `${origin}/public/venues/x` }, {}],
    ["a health endpoint", { href: `${origin}/health/system` }, {}],
    ["a file", { href: `${origin}/security.txt` }, {}],
    ["a click the app already handled", {}, { defaultPrevented: true }],
    ["a modified click", {}, { modified: true }],
    ["a middle click", {}, { button: 1 }],
  ])("leaves %s to the browser", (_name, linkPatch, clickPatch) => {
    expect(linkTarget({ ...link, ...linkPatch }, { ...click, ...clickPatch }, origin)).toBeNull();
  });
});
