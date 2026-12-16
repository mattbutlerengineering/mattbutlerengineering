import { describe, it, expect } from "vitest";
import { ART } from "./night-palette.js";
import { buildNightArt, type PNode } from "./night-shapes.js";

function walk(nodes: readonly PNode[], visit: (n: PNode) => void): void {
  nodes.forEach((n) => {
    visit(n);
    walk(n.children, visit);
  });
}

describe("buildNightArt", () => {
  const art = buildNightArt();

  it("cuts nine layers, back to front, with deepening parallax", () => {
    expect(art.layers.map((l) => l.id)).toEqual([
      "L0",
      "L1",
      "L2",
      "L3",
      "L4",
      "L5",
      "L6",
      "L7",
      "L8",
    ]);
    const depths = art.layers.map((l) => l.depth);
    expect([...depths].sort((a, b) => a - b)).toEqual(depths);
  });

  it("is deterministic: the same street every call", () => {
    expect(JSON.stringify(buildNightArt())).toBe(JSON.stringify(art));
  });

  it("registers every light, person, note, umbrella and rain group the clock drives", () => {
    const tagged = new Set<number>();
    walk(
      art.layers.flatMap((l) => l.nodes),
      (n) => {
        const idx = n.attrs["data-reg"];
        if (typeof idx === "number") tagged.add(idx);
      }
    );
    expect(tagged.size).toBe(art.regs.length);
    expect(art.regs.length).toBeGreaterThan(100);
    expect(art.regs.filter((r) => r.cls === "closed")).toHaveLength(2);
  });

  it("holds four notes and the OPEN sign as catalog keys, never as literal words", () => {
    const keys: string[] = [];
    walk(
      art.layers.flatMap((l) => l.nodes),
      (n) => {
        if (n.textKey) keys.push(n.textKey);
        expect(n.text).toBeUndefined();
      }
    );
    expect(keys).toContain("sign");
    expect(keys.filter((k) => k.startsWith("notes.") && k.endsWith(".title"))).toHaveLength(4);
  });

  it("carries two walker groups for the clock to move", () => {
    let walkers = 0;
    walk(
      art.layers.flatMap((l) => l.nodes),
      (n) => {
        if (typeof n.attrs["data-walker"] === "number") walkers += 1;
      }
    );
    expect(walkers).toBe(2);
  });

  it("only uses colours from the ART palette", () => {
    const allowed = new Set<string>(Object.values(ART));
    const stray: string[] = [];
    walk(
      art.layers.flatMap((l) => l.nodes),
      (n) => {
        Object.values(n.attrs).forEach((v) => {
          if (typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v) && !allowed.has(v))
            stray.push(v);
        });
      }
    );
    expect(stray).toEqual([]);
  });
});
