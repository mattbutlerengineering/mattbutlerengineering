/**
 * The paper street, cut from shapes. Pure and seeded: `buildNightArt()` returns
 * the same tree every call, drawn in the order the artifact drew it so the
 * random draws line up and the street matches the design.
 *
 * Shapes never carry a literal colour. A node names a colour through `ART`
 * (fixed paper), a `c-*` / `s-*` class (tones the clock mixes, set as
 * `--pn-*` variables) or a `var(--pn-*)` reference. Things the clock switches
 * on and off carry `data-reg`, an index into `NightArt.regs`.
 */
import { ART } from "./night-palette.js";
import {
  CANDLE_SPANS,
  NEON_SPANS,
  RAIN_SPANS,
  UMBRELLA_CLOSED_SPANS,
  type Span,
} from "./night-script.js";

type NoteKey = "terrace" | "late" | "numbers" | "briefing";

/** Catalog keys under `showcase.night.` for text the art shows. */
export type NightTextKey = "sign" | `notes.${NoteKey}.${"title" | "body"}`;

export type AttrValue = string | number | Readonly<Record<string, string | number>>;

export interface PNode {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, AttrValue>>;
  readonly children: readonly PNode[];
  /** Literal text (digits and punctuation only; words go through `textKey`). */
  readonly text?: string;
  /** Catalog key under `showcase.night.`, for text a visitor reads. */
  readonly textKey?: NightTextKey;
}

/** A thing the clock toggles a class on, by hour span. */
export interface Reg {
  /** "on" for lights, people and notes; "closed" for the folding umbrellas. */
  readonly cls: "on" | "closed";
  readonly spans: readonly Span[];
}

export interface Layer {
  readonly id: string;
  readonly depth: number;
  /** The paper's own drop shadow: offset, blur, alpha. Flat layers have none. */
  readonly shadow?: { readonly y: number; readonly blur: number; readonly alpha: number };
  readonly nodes: readonly PNode[];
}

export interface NightArt {
  readonly layers: readonly Layer[];
  readonly regs: readonly Reg[];
}

interface Mut {
  tag: string;
  attrs: Record<string, AttrValue>;
  children: Mut[];
  text?: string;
  textKey?: NightTextKey;
}

const f = (n: number): string => (+n).toFixed(1);

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Attrs = Record<string, AttrValue>;

/** Build the whole street. Mutation stays inside this function; the result is read-only. */
export function buildNightArt(): NightArt {
  const R = rng(23);
  const rr = (a: number, b: number): number => a + R() * (b - a);
  const regs: Reg[] = [];

  const el = (tag: string, attrs: Attrs = {}, parent?: Mut): Mut => {
    const node: Mut = { tag, attrs: { ...attrs }, children: [] };
    parent?.children.push(node);
    return node;
  };
  const addClass = (node: Mut, cls: string): void => {
    const current = node.attrs["class"];
    node.attrs["class"] = typeof current === "string" ? `${current} ${cls}` : cls;
  };
  const register = (node: Mut, cls: Reg["cls"], spans: readonly Span[]): void => {
    node.attrs["data-reg"] = regs.length;
    regs.push({ cls, spans });
  };
  const lightOn = (node: Mut, spans: readonly Span[]): void => register(node, "on", spans);
  const presentDuring = (node: Mut, spans: readonly Span[]): void => {
    addClass(node, "who");
    register(node, "on", spans);
  };

  const leafD = (s: number, wr: number): string =>
    `M0,0 Q${f(s * 0.42)},${f(-s * wr)} ${f(s)},0 Q${f(s * 0.42)},${f(s * wr)} 0,0Z`;

  interface SprigOpts {
    c: string;
    leaf: number;
    count?: number;
    wr?: number;
    bend?: number;
    stem?: number;
    spread?: number;
  }
  function sprig(g: Mut, x: number, y: number, ang: number, len: number, o: SprigOpts): void {
    const a = (ang * Math.PI) / 180;
    const b = ((o.bend || 0) * Math.PI) / 180;
    const x2 = x + Math.cos(a) * len;
    const y2 = y + Math.sin(a) * len;
    const mx = x + Math.cos(a + b) * len * 0.55;
    const my = y + Math.sin(a + b) * len * 0.55;
    el(
      "path",
      {
        d: `M${f(x)},${f(y)} Q${f(mx)},${f(my)} ${f(x2)},${f(y2)}`,
        fill: "none",
        style: { stroke: `var(--pn-${o.c})` },
        strokeWidth: o.stem || 2.4,
        strokeLinecap: "round",
      },
      g
    );
    const n = o.count || 7;
    for (let i = 1; i <= n; i++) {
      const t = 0.12 + (0.88 * i) / n;
      const u = 1 - t;
      const px = u * u * x + 2 * u * t * mx + t * t * x2;
      const py = u * u * y + 2 * u * t * my + t * t * y2;
      const ta =
        (Math.atan2(2 * u * (my - y) + 2 * t * (y2 - my), 2 * u * (mx - x) + 2 * t * (x2 - mx)) *
          180) /
        Math.PI;
      const s = o.leaf * (1 - 0.45 * t) * rr(0.85, 1.12);
      for (const side of i === n ? [0] : [-1, 1]) {
        el(
          "path",
          {
            d: leafD(s, o.wr || 0.32),
            class: `c-${o.c}`,
            transform: `translate(${f(px)},${f(py)}) rotate(${f(ta + side * (o.spread || 48) + rr(-6, 6))})`,
          },
          g
        );
      }
    }
  }
  const sway = (p: Mut, ox: number, oy: number, dur: number, delay: number): Mut =>
    el(
      "g",
      {
        class: "sway",
        style: {
          transformOrigin: `${f(ox)}px ${f(oy)}px`,
          animationDuration: `${f(dur)}s`,
          animationDelay: `${f(delay)}s`,
        },
      },
      p
    );

  interface PersonOpts {
    stand?: boolean;
    apron?: boolean;
    umbrella?: boolean;
  }
  function person(g: Mut, x: number, y: number, s = 1, o: PersonOpts = {}): Mut {
    const wrap = el("g", {}, g);
    const p = el("g", { transform: `translate(${f(x)},${f(y)}) scale(${s})` }, wrap);
    if (o.stand) {
      el("path", { d: "M-11,0 L-9,-38 Q-10,-62 0,-64 Q10,-62 9,-38 L11,0Z", class: "c-ink" }, p);
      el("circle", { cx: 0, cy: -74, r: 9, class: "c-ink" }, p);
      if (o.apron) el("path", { d: "M-7,-44 H7 L8,-8 H-8Z", fill: ART.paper }, p);
      if (o.umbrella) {
        el("line", { x1: 12, y1: -30, x2: 12, y2: -96, stroke: ART.ink, strokeWidth: 2 }, p);
        el(
          "path",
          {
            d: "M-20,-92 Q12,-124 44,-92 Q36,-96 28,-92 Q20,-96 12,-92 Q4,-96 -4,-92 Q-12,-96 -20,-92Z",
            fill: ART.umbrellaGold,
          },
          p
        );
      }
    } else {
      el("path", { d: "M-12,0 Q-14,-26 0,-30 Q14,-26 12,0Z", class: "c-ink" }, p);
      el("circle", { cx: 0, cy: -39, r: 8.5, class: "c-ink" }, p);
    }
    return wrap;
  }
  function table(g: Mut, x: number, y: number, withCandle = true): void {
    el("rect", { x: x - 30, y, width: 60, height: 5, rx: 1, fill: ART.paper }, g);
    el("rect", { x: x - 2, y: y + 5, width: 4, height: 30, class: "c-ink" }, g);
    el("rect", { x: x - 12, y: y + 33, width: 24, height: 3, class: "c-ink" }, g);
    if (withCandle) {
      el("rect", { x: x - 2, y: y - 9, width: 4, height: 9, fill: ART.paper }, g);
      const fl = el("g", { class: "lit" }, g);
      register(fl, "on", CANDLE_SPANS);
      el("circle", { cx: x, cy: y - 13, r: 10, fill: "url(#pn-lamp)", class: "flick" }, fl);
      el("ellipse", { cx: x, cy: y - 12, rx: 1.8, ry: 3, fill: ART.flame }, fl);
    }
  }
  function note(
    g: Mut,
    x: number,
    y: number,
    w: number,
    key: NoteKey,
    lines: number,
    span: Span
  ): void {
    const n = el("g", { class: "note", style: { transformOrigin: `${x}px ${y + 30}px` } }, g);
    register(n, "on", [span]);
    const h = 14 + lines * 15;
    el("rect", { x, y, width: w, height: h, rx: 6, fill: ART.notePaper }, n);
    const tx = x + 16;
    el(
      "path",
      {
        d: `M${tx - 7},${y + h - 1} L${tx},${y + h + 9} L${tx + 7},${y + h - 1}Z`,
        fill: ART.notePaper,
      },
      n
    );
    (["title", "body"] as const).forEach((part, i) => {
      const tt = el(
        "text",
        {
          x: x + 10,
          y: y + 20 + i * 15,
          class: "note-text",
          fontSize: 11,
          fontWeight: i === 0 ? 600 : 400,
          fill: i === 0 ? ART.ink : ART.noteBody,
        },
        n
      );
      tt.textKey = `notes.${key}.${part}`;
    });
  }

  /* ================= L0: sky ================= */
  const L0: Mut = el("g");
  el("rect", { x: -60, y: -60, width: 1320, height: 920, fill: "url(#pn-sky)" }, L0);
  const stars = el("g", { "data-pn": "stars", opacity: 0 }, L0);
  for (let i = 0; i < 60; i++) {
    const x = rr(0, 1200);
    const y = rr(10, 360);
    const s = rr(1.4, 3.6);
    el(
      "path",
      {
        d: `M${f(x)},${f(y - s)} L${f(x + s * 0.25)},${f(y)} L${f(x)},${f(y + s)} L${f(x - s * 0.25)},${f(y)}Z M${f(x - s)},${f(y)} L${f(x)},${f(y + s * 0.25)} L${f(x + s)},${f(y)} L${f(x)},${f(y - s * 0.25)}Z`,
        fill: ART.star,
        opacity: f(rr(0.4, 1)),
      },
      stars
    );
  }
  const sun = el("g", { "data-pn": "sun" }, L0);
  el("circle", { r: 140, fill: "url(#pn-sunGlow)" }, sun);
  el("circle", { r: 40, fill: ART.sunCore }, sun);
  el("circle", { r: 31, fill: ART.sunDisc }, sun);
  const moon = el("g", { "data-pn": "moon", opacity: 0 }, L0);
  el("circle", { r: 130, fill: "url(#pn-moonGlow)" }, moon);
  el("circle", { r: 34, fill: ART.moon }, moon);
  el("circle", { cx: 12, cy: -8, r: 30, fill: ART.moonShade, opacity: 0.5 }, moon);

  /* ================= L1: clouds + birds ================= */
  const L1: Mut = el("g");
  const cloud = (cx: number, cy: number, sc: number, dur: number, delay: number): void => {
    const b = el(
      "g",
      { class: "bob", style: { animationDuration: `${dur}s`, animationDelay: `${delay}s` } },
      L1
    );
    el(
      "line",
      {
        x1: cx,
        y1: -60,
        x2: cx,
        y2: cy - 28 * sc,
        stroke: ART.cloudLine,
        strokeWidth: 1.1,
        opacity: 0.55,
      },
      b
    );
    const c = el("g", { filter: "url(#pn-rough)" }, b);
    (
      [
        [-46, 6, 24],
        [-20, -8, 30],
        [12, -14, 34],
        [44, 0, 26],
        [66, 10, 16],
        [-66, 12, 14],
      ] as const
    ).forEach(([dx, dy, r]) =>
      el("circle", { cx: f(cx + dx * sc), cy: f(cy + dy * sc), r: f(r * sc), class: "c-cloud" }, c)
    );
    el(
      "rect",
      {
        x: f(cx - 78 * sc),
        y: f(cy + 6 * sc),
        width: f(156 * sc),
        height: f(20 * sc),
        rx: f(10 * sc),
        class: "c-cloud",
      },
      c
    );
  };
  cloud(200, 175, 0.9, 7, 0);
  cloud(1010, 135, 0.8, 8, -3);
  cloud(640, 215, 0.5, 9, -5);
  const flock = el("g", { "data-pn": "birds" }, L1);
  const flight = el("g", { class: "fly" }, flock);
  (
    [
      [0, 250, 1],
      [44, 236, 0.8],
      [88, 256, 0.9],
    ] as const
  ).forEach(([x, y, s], i) => {
    const p = el("g", { transform: `translate(${x},${y}) scale(${s})` }, flight);
    el(
      "path",
      {
        d: "M0,0 Q9,-10 18,0 Q27,-10 36,0",
        fill: "none",
        stroke: ART.bird,
        strokeWidth: 3,
        strokeLinecap: "round",
        class: "flap",
        style: { animationDelay: `${-i * 0.23}s` },
      },
      p
    );
  });

  /* ================= skyline ================= */
  function skyline(
    g: Mut,
    cls: string,
    base: number,
    minH: number,
    maxH: number,
    wFrom: number,
    wTo: number,
    winChance: number
  ): void {
    let x = -40;
    while (x < 1240) {
      const w = rr(wFrom, wTo);
      const h = rr(minH, maxH);
      const top = base - h;
      el("rect", { x: f(x), y: f(top), width: f(w + 1), height: f(h + 200), class: cls }, g);
      const r = R();
      if (r < 0.25) {
        el(
          "rect",
          { x: f(x + w * 0.2), y: f(top - 14), width: f(w * 0.25), height: 16, class: cls },
          g
        );
      } else if (r < 0.4) {
        el("rect", { x: f(x + w * 0.55), y: f(top - 26), width: 14, height: 20, class: cls }, g);
        el(
          "path",
          {
            d: `M${f(x + w * 0.55 - 3)},${f(top - 26)} L${f(x + w * 0.55 + 7)},${f(top - 36)} L${f(x + w * 0.55 + 17)},${f(top - 26)}Z`,
            class: cls,
          },
          g
        );
      } else if (r < 0.55) {
        el(
          "path",
          {
            d: `M${f(x)},${f(top)} L${f(x + w / 2)},${f(top - w * 0.3)} L${f(x + w)},${f(top)}Z`,
            class: cls,
          },
          g
        );
      }
      for (let wy = top + 14; wy < base - 10; wy += 18) {
        for (let wx = x + 8; wx < x + w - 10; wx += 15) {
          if (R() < winChance) {
            const on = rr(17.6, 20.5);
            const off = rr(22, 29.5);
            const win = el(
              "rect",
              { x: f(wx), y: f(wy), width: 6, height: 8, fill: ART.windowFar, class: "lit" },
              g
            );
            lightOn(win, [[on, off]]);
          }
        }
      }
      x += w + rr(0, 6);
    }
  }

  /* ================= L2 / L3: skylines ================= */
  const L2 = el("g");
  skyline(el("g", {}, L2), "c-far", 470, 70, 200, 40, 90, 0.16);
  const L3 = el("g");
  skyline(el("g", {}, L3), "c-mid", 520, 60, 180, 60, 120, 0.12);

  /* ================= L4: neighbours + the restaurant ================= */
  const L4: Mut = el("g");
  {
    const g = L4;
    // left neighbour
    el("rect", { x: 110, y: 360, width: 262, height: 300, class: "c-nb" }, g);
    el("rect", { x: 100, y: 352, width: 282, height: 12, class: "c-nb2" }, g);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 4; c++) {
        const x = 132 + c * 60;
        const y = 384 + r * 62;
        if (r === 2) continue;
        el("rect", { x: x - 3, y: y - 3, width: 40, height: 46, class: "c-nb2" }, g);
        el("rect", { x, y, width: 34, height: 40, fill: ART.glass }, g);
        const w = el(
          "rect",
          { x, y, width: 34, height: 40, fill: ART.windowWarm, class: "lit" },
          g
        );
        lightOn(w, [
          [rr(17.8, 21), rr(22.5, 27)],
          [rr(30.2, 30.6), 31.5],
        ]);
        el(
          "path",
          {
            d: `M${x + 17},${y} V${y + 40} M${x},${y + 20} H${x + 34}`,
            class: "s-ink",
            strokeWidth: 2.5,
            opacity: 0.6,
          },
          g
        );
      }
    }
    // closed shop shutter
    el("rect", { x: 140, y: 540, width: 200, height: 120, class: "c-nb2" }, g);
    for (let y = 548; y < 660; y += 9) {
      el("rect", { x: 146, y, width: 188, height: 5, class: "c-nb" }, g);
    }

    // right neighbour
    el("rect", { x: 1072, y: 330, width: 200, height: 330, class: "c-nb2" }, g);
    el("rect", { x: 1064, y: 322, width: 216, height: 12, class: "c-nb" }, g);
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 3; c++) {
        const x = 1094 + c * 56;
        const y = 352 + r * 70;
        el("rect", { x, y, width: 30, height: 44, fill: ART.glass }, g);
        const w = el(
          "rect",
          { x, y, width: 30, height: 44, fill: ART.windowWarm, class: "lit" },
          g
        );
        lightOn(w, [[rr(17.5, 20.5), rr(21.5, 28.5)]]);
        el("rect", { x: x - 3, y: y + 44, width: 36, height: 4, class: "c-nb" }, g);
      }
    }

    /* ---- the restaurant ---- */
    el("rect", { x: 380, y: 258, width: 440, height: 400, class: "c-fac" }, g);
    el("rect", { x: 368, y: 246, width: 464, height: 16, class: "c-fac2" }, g);
    el("rect", { x: 376, y: 262, width: 448, height: 6, class: "c-ink", opacity: 0.15 }, g);
    // apartments above
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 4; c++) {
        const x = 420 + c * 96;
        const y = 288 + r * 66;
        el("rect", { x: x - 4, y: y - 4, width: 58, height: 52, class: "c-fac2" }, g);
        el("rect", { x, y, width: 50, height: 44, fill: ART.glass }, g);
        const w = el(
          "rect",
          { x, y, width: 50, height: 44, fill: ART.windowWarm, class: "lit" },
          g
        );
        lightOn(w, [
          [rr(18.5, 22), rr(23.5, 26.5)],
          [rr(30, 30.8), 32],
        ]);
        el(
          "path",
          { d: `M${x + 25},${y} V${y + 44}`, class: "s-ink", strokeWidth: 2.5, opacity: 0.55 },
          g
        );
        el("rect", { x: x - 6, y: y + 44, width: 62, height: 5, class: "c-fac2" }, g);
      }
    }
    // signboard with emblem
    el("rect", { x: 430, y: 426, width: 340, height: 34, rx: 3, fill: ART.ink }, g);
    const em = el("g", { transform: "translate(600,443)" }, g);
    el("circle", { r: 11, fill: "none", stroke: ART.gold, strokeWidth: 2 }, em);
    el(
      "path",
      {
        d: "M-22,-10 V10 M-26,-10 V-3 Q-22,1 -18,-3 V-10 M22,-10 Q28,-2 22,4 V10",
        fill: "none",
        stroke: ART.gold,
        strokeWidth: 2,
        strokeLinecap: "round",
      },
      em
    );
    [-120, -80, 80, 120].forEach((dx) =>
      el("circle", { cx: 600 + dx, cy: 443, r: 2.2, fill: ART.gold }, g)
    );
    const signGlow = el(
      "rect",
      {
        x: 430,
        y: 426,
        width: 340,
        height: 34,
        rx: 3,
        fill: "none",
        stroke: ART.windowFar,
        strokeWidth: 1.5,
        class: "lit",
        filter: "url(#pn-blur6)",
      },
      g
    );
    lightOn(signGlow, [[17, 23.6]]);

    // interior
    const win = el("g", { clipPath: "url(#pn-winClip)" }, g);
    el("rect", { x: 410, y: 500, width: 290, height: 142, fill: ART.interior }, win);
    const warm = el("g", { class: "lit" }, win);
    el("rect", { x: 410, y: 500, width: 290, height: 142, fill: ART.warm }, warm);
    el("rect", { x: 410, y: 500, width: 290, height: 142, fill: "url(#pn-spill)" }, warm);
    lightOn(warm, [
      [15.45, 24.15],
      [30.3, 40],
    ]);
    const dim = el("g", { class: "lit" }, win);
    el("ellipse", { cx: 672, cy: 560, rx: 60, ry: 50, fill: "url(#pn-spill)" }, dim);
    lightOn(dim, [[24.1, 30.4]]);
    // shelves + bottles
    el("rect", { x: 630, y: 528, width: 70, height: 3, class: "c-ink", opacity: 0.7 }, win);
    el("rect", { x: 630, y: 552, width: 70, height: 3, class: "c-ink", opacity: 0.7 }, win);
    for (let i = 0; i < 7; i++) {
      const x = 636 + i * 9;
      el(
        "path",
        {
          d: `M${x},528 V${518 - (i % 3) * 2} h3 V${512 - (i % 2) * 3} h2 V${518 - (i % 3) * 2} h3 V528Z`,
          class: "c-ink",
          opacity: 0.75,
        },
        win
      );
    }
    // pendants
    [455, 560].forEach((x) => {
      el("line", { x1: x, y1: 500, x2: x, y2: 526, class: "s-ink", strokeWidth: 1.5 }, win);
      el("path", { d: `M${x - 10},534 Q${x},518 ${x + 10},534Z`, class: "c-ink" }, win);
      const pl = el("g", { class: "lit" }, win);
      el("circle", { cx: x, cy: 538, r: 26, fill: "url(#pn-lamp)" }, pl);
      lightOn(pl, [[16.9, 24]]);
    });
    // staff (before and through service)
    const staff = person(win, 612, 640, 0.95, { stand: true, apron: true });
    presentDuring(staff, [
      [15.4, 24.05],
      [30.6, 40],
    ]);
    // tables + diners
    const tables: readonly (readonly [number, number])[] = [
      [455, 604],
      [560, 604],
      [660, 612],
    ];
    const seatSpans: readonly (readonly [readonly Span[], readonly Span[]])[] = [
      [
        [
          [17.2, 21.6],
          [21.9, 23.45],
        ],
        [
          [17.2, 21.6],
          [21.9, 23.45],
        ],
      ],
      [[[18.1, 23.3]], [[18.1, 23.3]]],
      [[[19.1, 23.5]], [[20.2, 23.5]]],
    ];
    tables.forEach(([x, y], i) => {
      if (i < 2) {
        const a = person(win, x - 26, y, 0.9);
        const b = person(win, x + 26, y, 0.9);
        presentDuring(a, seatSpans[i]?.[0] ?? []);
        presentDuring(b, seatSpans[i]?.[1] ?? []);
        table(win, x, y);
      }
    });
    {
      // bar stools by the shelves
      const a = person(win, 650, 612, 0.85);
      const b = person(win, 684, 612, 0.85);
      presentDuring(a, seatSpans[2]?.[0] ?? []);
      presentDuring(b, seatSpans[2]?.[1] ?? []);
      el("rect", { x: 628, y: 612, width: 72, height: 6, fill: ART.paper }, win);
      el("rect", { x: 632, y: 618, width: 64, height: 24, class: "c-ink" }, win);
    }
    // neon OPEN
    const ng = el("g", {}, g);
    const neonBox = el(
      "rect",
      { x: 432, y: 514, width: 74, height: 30, rx: 8, class: "neon", strokeWidth: 2.2 },
      ng
    );
    register(neonBox, "on", NEON_SPANS);
    const neonText = el(
      "text",
      {
        x: 469,
        y: 535,
        textAnchor: "middle",
        fontSize: 16,
        fontWeight: 600,
        letterSpacing: 2,
        class: "neon note-text",
        strokeWidth: 1.3,
      },
      ng
    );
    neonText.textKey = "sign";
    register(neonText, "on", NEON_SPANS);
    // window frame
    el(
      "path",
      {
        d: "M410,500 H700 V642 H410Z M507,500 V642 M603,500 V642",
        fill: "none",
        class: "s-fac2",
        strokeWidth: 6,
      },
      g
    );
    el(
      "path",
      {
        d: "M410,500 H700 V642 H410Z",
        fill: "none",
        class: "s-ink",
        strokeWidth: 1.5,
        opacity: 0.4,
      },
      g
    );
    el("path", { d: "M430,640 L500,500 H520 L450,640Z", fill: ART.shine, opacity: 0.07 }, g);
    el("rect", { x: 400, y: 640, width: 310, height: 12, class: "c-fac2" }, g);
    // door
    el("rect", { x: 712, y: 500, width: 80, height: 158, class: "c-fac2" }, g);
    el("rect", { x: 722, y: 512, width: 60, height: 146, fill: ART.interior }, g);
    const dl = el(
      "rect",
      { x: 722, y: 512, width: 60, height: 146, fill: ART.warm, class: "lit" },
      g
    );
    lightOn(dl, [
      [15.45, 24.15],
      [30.3, 40],
    ]);
    el(
      "rect",
      { x: 730, y: 520, width: 44, height: 80, fill: "none", class: "s-fac2", strokeWidth: 4 },
      g
    );
    el("circle", { cx: 774, cy: 600, r: 3, fill: ART.gold }, g);

    // awning
    const aw = el("g", {}, g);
    for (let i = 0; i < 12; i++) {
      const x0 = 392 + i * 36;
      el(
        "path",
        {
          d: `M${x0},468 H${x0 + 36} L${x0 + 36 + (i - 5.5) * 2.2},506 H${x0 + (i - 5.5) * 2.2}Z`,
          class: i % 2 ? "c-awn2" : "c-awn1",
        },
        aw
      );
    }
    el("rect", { x: 386, y: 462, width: 440, height: 8, fill: ART.ink }, aw);
    let sc = "M378,505";
    for (let i = 0; i < 12; i++) {
      const x0 = 378 + i * 38;
      sc += ` Q${x0 + 19},${520} ${x0 + 38},505`;
    }
    el("path", { d: sc + " Z", class: "c-awn2" }, aw);
  }

  /* ================= L5: sidewalk, terrace, lamp, notes ================= */
  const L5: Mut = el("g");
  {
    const g = L5;
    el("rect", { x: -40, y: 652, width: 1280, height: 52, class: "c-walk" }, g);
    el("rect", { x: -40, y: 700, width: 1280, height: 8, class: "c-fac2" }, g);
    const sp = el(
      "ellipse",
      { cx: 580, cy: 672, rx: 190, ry: 26, fill: "url(#pn-spill)", class: "lit" },
      g
    );
    lightOn(sp, [[16.9, 24.1]]);

    // street lamp
    const lamp = el("g", {}, g);
    el("rect", { x: 316, y: 470, width: 7, height: 206, class: "c-ink" }, lamp);
    el("rect", { x: 310, y: 672, width: 19, height: 8, class: "c-ink" }, lamp);
    el(
      "path",
      { d: "M319,474 Q319,446 348,446", fill: "none", class: "s-ink", strokeWidth: 5 },
      lamp
    );
    el("path", { d: "M336,446 h24 l-4,22 h-16Z", class: "c-ink" }, lamp);
    const lampOn = el("g", { class: "lit" }, lamp);
    el("polygon", { points: "340,466 356,466 410,680 286,680", fill: "url(#pn-cone)" }, lampOn);
    el("circle", { cx: 348, cy: 462, r: 40, fill: "url(#pn-lamp)" }, lampOn);
    el("rect", { x: 342, y: 452, width: 12, height: 14, fill: ART.lampBulb }, lampOn);
    lightOn(lampOn, [[17.6, 30.3]]);

    // string lights from the restaurant to the terrace post
    el("rect", { x: 1058, y: 470, width: 5, height: 190, class: "c-ink" }, g);
    el(
      "path",
      { d: "M824,474 Q942,520 1060,474", fill: "none", class: "s-ink", strokeWidth: 1.4 },
      g
    );
    const bulbs = el("g", { class: "lit" }, g);
    for (let i = 1; i < 10; i++) {
      const t = i / 10;
      const x = (1 - t) ** 2 * 824 + 2 * (1 - t) * t * 942 + t * t * 1060;
      const y = (1 - t) ** 2 * 474 + 2 * (1 - t) * t * 520 + t * t * 474;
      el("circle", { cx: f(x), cy: f(y + 5), r: 9, fill: "url(#pn-lamp)" }, bulbs);
      el("circle", { cx: f(x), cy: f(y + 5), r: 2.6, fill: ART.lampBulb }, bulbs);
    }
    lightOn(bulbs, [[17.4, 23.6]]);

    // terrace: two tables with umbrellas that fold when the rain comes
    (
      [
        [892, 0],
        [1004, 1],
      ] as const
    ).forEach(([x, k]) => {
      const pA = person(g, x - 26, 622, 0.9);
      const pB = person(g, x + 26, 622, 0.9);
      const stay: readonly Span[] = k ? [[18.3, 20.12]] : [[17.5, 20.12]];
      presentDuring(pA, stay);
      presentDuring(pB, stay);
      (
        [
          [x - 40, 1],
          [x + 40, -1],
        ] as const
      ).forEach(([cx, d]) =>
        el(
          "path",
          {
            d: `M${cx},620 V660 M${cx - 10 * d},620 V586 M${cx - 10 * d},630 H${cx + 8 * d}`,
            fill: "none",
            class: "s-ink",
            strokeWidth: 2.4,
          },
          g
        )
      );
      table(g, x, 622, false);
      el("line", { x1: x, y1: 540, x2: x, y2: 622, class: "s-ink", strokeWidth: 2.5 }, g);
      const u = el("g", { class: "fold", style: { transformOrigin: `${x}px 540px` } }, g);
      register(u, "closed", UMBRELLA_CLOSED_SPANS);
      let d = `M${x - 62},566 Q${x},516 ${x + 62},566`;
      for (let i = 6; i > 0; i--) {
        const a = x - 62 + (i * 124) / 6;
        const b = a - 124 / 6;
        d += ` Q${f((a + b) / 2)},${574} ${f(b)},566`;
      }
      el("path", { d: d + "Z", class: "c-awn2" }, u);
      el(
        "path",
        { d: `M${x},529 L${x - 22},566 L${x + 22},566Z`, class: "c-awn1", opacity: 0.9 },
        u
      );
      el("circle", { cx: x, cy: 527, r: 3.5, class: "c-ink" }, u);
    });
    // planters at the terrace edge
    [836, 1084].forEach((x) => {
      el("rect", { x: x - 18, y: 628, width: 36, height: 30, class: "c-fac2" }, g);
      const s = sway(g, x, 630, rr(5, 7), -rr(0, 4));
      for (let i = 0; i < 4; i++) {
        sprig(s, x + rr(-8, 8), 630, rr(-125, -55), rr(36, 56), {
          c: "leaf",
          leaf: 13,
          count: 6,
          wr: 0.3,
        });
      }
    });

    // the walkers: a pair arriving at the doors, and a guest in the rain
    const pair1 = el("g", { "data-walker": 0, opacity: 0 }, g);
    person(pair1, 0, 668, 0.98, { stand: true });
    person(pair1, 24, 668, 0.92, { stand: true });
    const pair2 = el("g", { "data-walker": 1, opacity: 0 }, g);
    person(pair2, 0, 668, 0.98, { stand: true, umbrella: true });
    person(pair2, 22, 668, 0.9, { stand: true });

    // little paper notes
    note(g, 800, 408, 232, "terrace", 2, [20.05, 20.95]);
    note(g, 790, 560, 150, "late", 2, [20.6, 21.4]);
    note(g, 452, 548, 206, "numbers", 2, [23.4, 24.6]);
    note(g, 430, 548, 168, "briefing", 2, [15.4, 16.9]);
  }

  /* ================= L6: road ================= */
  const L6: Mut = el("g");
  {
    const g = L6;
    el("rect", { x: -40, y: 708, width: 1280, height: 120, class: "c-road" }, g);
    for (let row = 0; row < 4; row++) {
      for (let x = -20 + (row % 2) * 22; x < 1230; x += 44) {
        el(
          "ellipse",
          { cx: x, cy: 724 + row * 22, rx: 18, ry: 6, class: "c-walk", opacity: 0.18 },
          g
        );
      }
    }
    const puddles = el("g", { class: "rain" }, g);
    register(puddles, "on", RAIN_SPANS);
    el("ellipse", { cx: 560, cy: 742, rx: 120, ry: 9, fill: ART.puddle, opacity: 0.35 }, puddles);
    el("ellipse", { cx: 930, cy: 770, rx: 80, ry: 7, fill: ART.puddle, opacity: 0.25 }, puddles);
    el("ellipse", { cx: 340, cy: 760, rx: 60, ry: 6, fill: ART.puddleSoft, opacity: 0.3 }, puddles);
  }

  /* ================= L7: rain ================= */
  const L7: Mut = el("g");
  {
    const g = el("g", { class: "rain" }, L7);
    register(g, "on", RAIN_SPANS);
    for (let i = 0; i < 140; i++) {
      const x = rr(-40, 1260);
      const y = rr(-40, 800);
      const len = rr(14, 26);
      el(
        "line",
        {
          x1: f(x),
          y1: f(y),
          x2: f(x - len * 0.22),
          y2: f(y + len),
          stroke: ART.rain,
          strokeWidth: 1.3,
          opacity: f(rr(0.35, 0.8)),
          strokeLinecap: "round",
          class: "drop",
          style: {
            animationDelay: `${f(-rr(0, 0.55))}s`,
            animationDuration: `${f(rr(0.45, 0.7))}s`,
          },
        },
        g
      );
    }
  }

  /* ================= L8: front foliage frame ================= */
  const L8: Mut = el("g");
  {
    const g = L8;
    const bush = (x: number, n: number, c: string): void => {
      for (let i = 0; i < n; i++) {
        const s = sway(g, x, 820, rr(5, 8), -rr(0, 6));
        sprig(s, x + rr(-30, 30), 830, rr(-130, -50), rr(110, 200), {
          c,
          leaf: rr(26, 36),
          count: 9,
          wr: 0.3,
          bend: rr(-20, 20),
          stem: 3,
        });
      }
    };
    bush(40, 7, "leaf");
    bush(130, 4, "leaf2");
    bush(1160, 7, "leaf");
    bush(1070, 4, "leaf2");
    [90, 1110].forEach((x) =>
      el(
        "path",
        { d: `M${x - 46},780 L${x - 38},830 H${x + 38} L${x + 46},780Z`, class: "c-fac2" },
        g
      )
    );
  }

  const shadows: readonly Layer["shadow"][] = [
    undefined,
    { y: 4, blur: 6, alpha: 0.3 },
    { y: 4, blur: 8, alpha: 0.32 },
    { y: 5, blur: 9, alpha: 0.38 },
    { y: 7, blur: 11, alpha: 0.45 },
    { y: 7, blur: 11, alpha: 0.48 },
    { y: 9, blur: 13, alpha: 0.5 },
    undefined,
    { y: 12, blur: 16, alpha: 0.55 },
  ];
  const depths = [0.02, 0.08, 0.14, 0.24, 0.4, 0.52, 0.7, 0.9, 1];
  const roots = [L0, L1, L2, L3, L4, L5, L6, L7, L8];
  const layers: Layer[] = roots.map((root, i) => ({
    id: `L${i}`,
    depth: depths[i] ?? 1,
    shadow: shadows[i],
    nodes: root.children,
  }));
  return { layers, regs };
}

let cached: NightArt | undefined;
/** The street is the same every time, so it is cut once per page load. */
export function nightArt(): NightArt {
  cached ??= buildNightArt();
  return cached;
}
