import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { hostConfig } from "../lib/host-brand.js";
import { InstallLinks } from "./InstallLinks.js";

const publicFile = (name: string) => resolve(__dirname, "../../public", name);

interface Manifest {
  readonly name: string;
  readonly start_url: string;
  readonly scope: string;
  readonly display: string;
  readonly icons: readonly { src: string; sizes: string; type: string; purpose?: string }[];
}

/** The width and height a PNG declares in its header. */
function pngSize(file: string): string {
  const bytes = readFileSync(file);
  return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}

// ADR-102: staff can put the app on a Home Screen. Each host installs under its own name.
describe.each([
  ["mattbutlerengineering.com", "/hospitality", "MBE Hospitality"],
  ["eat-sheet.com", "", "eat-sheet"],
])("InstallLinks on %s", (hostname, base, name) => {
  const links = () => {
    const view = render(<InstallLinks host={hostConfig(hostname)} />);
    const href = (rel: string) =>
      document.head.querySelector(`link[rel="${rel}"]`)?.getAttribute("href");
    return { view, href };
  };
  const manifest = (): Manifest => {
    const href = links().href("manifest")!;
    return JSON.parse(readFileSync(publicFile(href.slice(base.length + 1)), "utf8")) as Manifest;
  };

  it("links a manifest and an icon from the app's own path, only while it is mounted", () => {
    const { view, href } = links();
    expect(href("manifest")).toMatch(new RegExp(`^${base}/[\\w-]+\\.webmanifest$`));
    expect(href("apple-touch-icon")).toBe(`${base}/icon-180.png`);
    expect(existsSync(publicFile("icon-180.png"))).toBe(true);
    view.unmount();
    expect(href("manifest")).toBeUndefined();
  });

  it("opens the app itself, whichever path serves it", () => {
    const { start_url, scope, display, name: actual } = manifest();
    expect(actual).toBe(name);
    expect(display).toBe("standalone");
    // Relative to the manifest, so one value is right at /hospitality/ and at a host's root.
    expect([start_url, scope]).toEqual(["./", "./"]);
  });

  it("ships every icon it lists, at the size it says, with one a launcher may crop", () => {
    const { icons } = manifest();
    for (const icon of icons) expect(pngSize(publicFile(icon.src))).toBe(icon.sizes);
    expect(icons.map((icon) => icon.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });
});

it("registers no service worker, so a reload never serves an old bundle", () => {
  const entry = readFileSync(resolve(__dirname, "../main.tsx"), "utf8");
  expect(entry).not.toMatch(/serviceWorker\s*\.\s*register|registerSW/);
});
