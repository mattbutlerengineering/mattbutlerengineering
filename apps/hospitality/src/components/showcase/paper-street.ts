/**
 * The paper street behind the showcase hero: a restaurant, its neighbours, a
 * skyline, a lamp, a terrace and foliage, cut as stacked paper layers.
 *
 * Pure data, so it can be tested without a DOM. A shape never carries a
 * colour: it names a `tone`, and `paper-street.module.css` gives every tone a
 * Rialto token. The page's theme therefore paints the street (light paper by
 * day, charcoal by night) and the lights come on through `data-lit`.
 */

import { BOOK_ROWS, STAR_COUNT, TABLE_COUNT, type NightArtState } from "./night/night-art.js";

export const TONES = [
  "far",
  "mid",
  "neighbour",
  "neighbourTrim",
  "facade",
  "trim",
  "velvet",
  "awningAlt",
  "ink",
  "silhouette",
  "pavement",
  "road",
  "leaf",
  "leafAlt",
  "cloud",
  "glass",
  "light",
  "glow",
  "neon",
  "sun",
  "moon",
] as const;

export type Tone = (typeof TONES)[number];

/** `light` shapes show only when the street is lit; the rest loop gently. */
export type Motion = "light" | "sway" | "bob" | "fly" | "flap" | "fill" | "rain";

export interface PaperShape {
  readonly tag: "g" | "rect" | "path" | "circle" | "ellipse" | "line";
  readonly attrs: Readonly<Record<string, string | number>>;
  readonly tone?: Tone;
  /** Stroke rather than fill with the tone. */
  readonly stroked?: boolean;
  readonly motion?: Motion;
  /** Sway pivot in view-box units. */
  readonly origin?: readonly [number, number];
  /** 0 to 1: how far into its first cycle a loop starts, so nothing moves in step. */
  readonly phase?: number;
  readonly children?: readonly PaperShape[];
}

export interface PaperLayer {
  /** 0 = far away, 1 = nearest the visitor. */
  readonly depth: number;
  readonly shapes: readonly PaperShape[];
}

/** View box: a wide street, restaurant centred at x 600, kerb at y 700. */
export const VIEW_BOX = "-600 200 2400 600";

type Attrs = Record<string, string | number>;

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

const shape = (
  tag: PaperShape["tag"],
  attrs: Attrs,
  tone?: Tone,
  extra: Partial<PaperShape> = {}
): PaperShape => ({ tag, attrs, ...(tone ? { tone } : {}), ...extra });

const rect = (x: number, y: number, width: number, height: number, tone: Tone, extra = {}) =>
  shape("rect", { x: r1(x), y: r1(y), width: r1(width), height: r1(height) }, tone, extra);
const path = (d: string, tone: Tone, extra: Partial<PaperShape> = {}) =>
  shape("path", { d }, tone, extra);
const circle = (cx: number, cy: number, r: number, tone: Tone, extra: Partial<PaperShape> = {}) =>
  shape("circle", { cx: r1(cx), cy: r1(cy), r: r1(r) }, tone, extra);
const group = (children: PaperShape[], extra: Partial<PaperShape> = {}) =>
  shape("g", {}, undefined, { children, ...extra });
const lit = (children: PaperShape[]) => group(children, { motion: "light" });

/** The sun is a paper disc in the sky layer; it sits lower as the evening comes on. */
function sunShapes(sun: NightArtState["sun"]): PaperShape[] {
  if (sun === "set") return [];
  const cy = sun === "high" ? 250 : sun === "low" ? 430 : 520;
  return [
    circle(560, cy, 70, "glow"),
    circle(560, cy, 40, "sun", { attrs: { cx: 560, cy, r: 40, "data-part": "sun" } }),
  ];
}

/** A paper moon with its glow, high over the street after hours. */
function moonShapes(): PaperShape[] {
  return [
    circle(900, 230, 64, "glow"),
    circle(900, 230, 30, "moon", { attrs: { cx: 900, cy: 230, r: 30, "data-part": "moon" } }),
  ];
}

/** Stars twinkle out of step: each fades in on its own phase. */
function starShapes(): PaperShape[] {
  return Array.from({ length: STAR_COUNT }, (_, i) => {
    const cx = 140 + i * 128 + (i % 2) * 40;
    const cy = 120 + ((i * 53) % 150);
    return circle(cx, cy, 2.2, "moon", {
      attrs: { cx, cy, r: 2.2, "data-part": "star" },
      motion: "fill",
      phase: r1((i % 5) / 5),
    });
  });
}

/**
 * The reservation book on the host stand: a cover with ruled lines. Rows write
 * in one after another, staggered by `phase`. Without playback every row rests
 * written in, so a still frame shows the finished book.
 */
function bookShapes(fill: number): PaperShape[] {
  const rows = Math.round(Math.min(Math.max(fill, 0), 1) * BOOK_ROWS);
  const written = Array.from({ length: rows }, (_, i) => {
    const width = 38 - (i % 3) * 7;
    return rect(645, 598 + i * 2.4, width, 1.4, "ink", {
      attrs: { x: 645, y: r1(598 + i * 2.4), width, height: 1.4, "data-part": "book-row" },
      motion: "fill",
      phase: r1(i / BOOK_ROWS),
    });
  });
  return [
    rect(640, 594, 50, 18, "cloud", {
      attrs: { x: 640, y: 594, width: 50, height: 18, "data-part": "book" },
    }),
    ...written,
  ];
}

/** Tables seat one after another against the clock; unplayed they rest seated. */
function tableShapes(fill: number): PaperShape[] {
  const seated = Math.round(Math.min(Math.max(fill, 0), 1) * TABLE_COUNT);
  return Array.from({ length: seated }, (_, i) => {
    const cx = 430 + i * 62;
    return circle(cx, 628, 11, "velvet", {
      attrs: { cx, cy: 628, r: 11, "data-part": "table" },
      motion: "fill",
      phase: r1(i / TABLE_COUNT),
    });
  });
}

/** Rain: thin slanted lines across the sky, falling on a loop while the step plays. */
function rainShapes(): PaperShape[] {
  const drops = Array.from({ length: 24 }, (_, i) => {
    const x = -560 + i * 100;
    const y = 240 + (i % 5) * 70;
    const d = `M${x},${y} l-8,26`;
    return path(d, "ink", {
      stroked: true,
      motion: "rain",
      phase: r1((i % 6) / 6),
      attrs: { d, strokeWidth: 1.6, strokeLinecap: "round", "data-part": "rain-drop" },
    });
  });
  return [group(drops)];
}

/** A barrier across the terrace tables once the assistant has closed it. */
function terraceBlockShapes(): PaperShape[] {
  return [
    rect(830, 600, 240, 10, "velvet", {
      attrs: { x: 830, y: 600, width: 240, height: 10, "data-part": "terrace-block" },
    }),
  ];
}

export function buildPaperStreet(seed = 23, night?: NightArtState): PaperLayer[] {
  const rand = rng(seed);
  const between = (a: number, b: number) => a + rand() * (b - a);

  const leaf = (s: number, wr: number) =>
    `M0,0 Q${r1(s * 0.42)},${r1(-s * wr)} ${r1(s)},0 Q${r1(s * 0.42)},${r1(s * wr)} 0,0Z`;

  /** A curved stem with paired leaves, the papercut frond. */
  function sprig(x: number, y: number, angle: number, len: number, tone: Tone, size: number) {
    const a = (angle * Math.PI) / 180;
    const bend = (between(-20, 20) * Math.PI) / 180;
    const x2 = x + Math.cos(a) * len;
    const y2 = y + Math.sin(a) * len;
    const mx = x + Math.cos(a + bend) * len * 0.55;
    const my = y + Math.sin(a + bend) * len * 0.55;
    const parts: PaperShape[] = [
      path(`M${r1(x)},${r1(y)} Q${r1(mx)},${r1(my)} ${r1(x2)},${r1(y2)}`, tone, {
        stroked: true,
        attrs: { d: `M${r1(x)},${r1(y)} Q${r1(mx)},${r1(my)} ${r1(x2)},${r1(y2)}`, strokeWidth: 3 },
      }),
    ];
    const count = 8;
    for (let i = 1; i <= count; i++) {
      const t = 0.12 + (0.88 * i) / count;
      const u = 1 - t;
      const px = u * u * x + 2 * u * t * mx + t * t * x2;
      const py = u * u * y + 2 * u * t * my + t * t * y2;
      const tangent =
        (Math.atan2(2 * u * (my - y) + 2 * t * (y2 - my), 2 * u * (mx - x) + 2 * t * (x2 - mx)) *
          180) /
        Math.PI;
      const s = size * (1 - 0.45 * t) * between(0.85, 1.12);
      for (const side of i === count ? [0] : [-1, 1]) {
        parts.push(
          path(leaf(s, 0.3), tone, {
            attrs: {
              d: leaf(s, 0.3),
              transform: `translate(${r1(px)},${r1(py)}) rotate(${r1(tangent + side * 50)})`,
            },
          })
        );
      }
    }
    return group(parts, {
      motion: "sway",
      origin: [r1(x), r1(y)],
      phase: r1(between(0, 1)),
    });
  }

  /** A row of flat-roofed buildings whose windows light at night. */
  function skyline(
    tone: Tone,
    base: number,
    minH: number,
    maxH: number,
    minW: number,
    maxW: number
  ) {
    const shapes: PaperShape[] = [];
    const lights: PaperShape[] = [];
    let x = -640;
    while (x < 1840) {
      const w = between(minW, maxW);
      const h = between(minH, maxH);
      const top = base - h;
      shapes.push(rect(x, top, w + 1, h + 200, tone));
      const roof = rand();
      if (roof < 0.3) shapes.push(rect(x + w * 0.2, top - 14, w * 0.25, 16, tone));
      else if (roof < 0.5)
        shapes.push(
          path(
            `M${r1(x)},${r1(top)} L${r1(x + w / 2)},${r1(top - w * 0.3)} L${r1(x + w)},${r1(top)}Z`,
            tone
          )
        );
      for (let wy = top + 14; wy < base - 10; wy += 18)
        for (let wx = x + 8; wx < x + w - 10; wx += 15)
          if (rand() < 0.14) lights.push(rect(wx, wy, 6, 8, "light"));
      x += w + between(0, 6);
    }
    return [...shapes, lit(lights)];
  }

  /* ── sky: clouds on strings, a few birds ── */
  const cloud = (cx: number, cy: number, sc: number, phase: number) =>
    group(
      [
        shape("line", { x1: cx, y1: 0, x2: cx, y2: r1(cy - 28 * sc), strokeWidth: 1 }, "trim", {
          stroked: true,
        }),
        ...[
          [-46, 6, 24],
          [-20, -8, 30],
          [12, -14, 34],
          [44, 0, 26],
          [66, 10, 16],
          [-66, 12, 14],
        ].map(([dx = 0, dy = 0, r = 0]) => circle(cx + dx * sc, cy + dy * sc, r * sc, "cloud")),
        rect(cx - 78 * sc, cy + 6 * sc, 156 * sc, 20 * sc, "cloud", {
          attrs: {
            x: r1(cx - 78 * sc),
            y: r1(cy + 6 * sc),
            width: r1(156 * sc),
            height: r1(20 * sc),
            rx: r1(10 * sc),
          },
        }),
      ],
      { motion: "bob", phase }
    );
  const bird = (x: number, y: number, s: number, i: number) =>
    group(
      [
        path("M0,0 Q9,-10 18,0 Q27,-10 36,0", "ink", {
          stroked: true,
          motion: "flap",
          phase: r1(i * 0.3),
          attrs: { d: "M0,0 Q9,-10 18,0 Q27,-10 36,0", strokeWidth: 3, strokeLinecap: "round" },
        }),
      ],
      { attrs: { transform: `translate(${x},${y}) scale(${s})` } }
    );
  const sky: PaperShape[] = [
    ...(night ? sunShapes(night.sun) : []),
    ...(night?.stars ? starShapes() : []),
    ...(night?.moon ? moonShapes() : []),
    cloud(200, 250, 0.9, 0),
    cloud(1010, 230, 0.8, 0.5),
    cloud(-330, 280, 0.7, 0.25),
    cloud(1560, 260, 0.75, 0.75),
    group([bird(0, 300, 1, 0), bird(44, 286, 0.8, 1), bird(88, 306, 0.9, 2)], { motion: "fly" }),
  ];

  /* ── the restaurant and its neighbours ── */
  const street: PaperShape[] = [];
  const lights: PaperShape[] = [];
  // left neighbour, shutters down
  street.push(rect(110, 360, 262, 300, "neighbour"), rect(100, 352, 282, 12, "neighbourTrim"));
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 4; col++) {
      const x = 132 + col * 60;
      const y = 384 + row * 62;
      street.push(rect(x - 3, y - 3, 40, 46, "neighbourTrim"), rect(x, y, 34, 40, "glass"));
      if (rand() < 0.7) lights.push(rect(x, y, 34, 40, "light"));
    }
  street.push(rect(140, 540, 200, 120, "neighbourTrim"));
  for (let y = 548; y < 660; y += 9) street.push(rect(146, y, 188, 5, "neighbour"));
  // right neighbour
  street.push(rect(1072, 330, 200, 330, "neighbourTrim"), rect(1064, 322, 216, 12, "neighbour"));
  for (let row = 0; row < 4; row++)
    for (let col = 0; col < 3; col++) {
      const x = 1094 + col * 56;
      const y = 352 + row * 70;
      street.push(rect(x, y, 30, 44, "glass"), rect(x - 3, y + 44, 36, 4, "neighbour"));
      if (rand() < 0.6) lights.push(rect(x, y, 30, 44, "light"));
    }
  // townhouses further along the street
  for (const [x0, w, top, tone] of [
    [-560, 180, 380, "neighbourTrim"],
    [-370, 210, 330, "neighbour"],
    [-150, 250, 400, "neighbourTrim"],
    [1290, 230, 370, "neighbour"],
    [1530, 260, 340, "neighbourTrim"],
  ] as const) {
    street.push(
      rect(x0, top, w, 660 - top, tone),
      rect(x0 - 8, top - 10, w + 16, 12, tone === "neighbour" ? "neighbourTrim" : "neighbour")
    );
    for (let y = top + 26; y < 600; y += 64)
      for (let x = x0 + 22; x < x0 + w - 40; x += 58) {
        street.push(rect(x, y, 32, 42, "glass"));
        if (rand() < 0.6) lights.push(rect(x, y, 32, 42, "light"));
      }
  }
  // the restaurant
  street.push(rect(380, 258, 440, 400, "facade"), rect(368, 246, 464, 16, "trim"));
  for (let row = 0; row < 2; row++)
    for (let col = 0; col < 4; col++) {
      const x = 420 + col * 96;
      const y = 288 + row * 66;
      street.push(
        rect(x - 4, y - 4, 58, 52, "trim"),
        rect(x, y, 50, 44, "glass"),
        rect(x - 6, y + 44, 62, 5, "trim")
      );
      if (rand() < 0.6) lights.push(rect(x, y, 50, 44, "light"));
    }
  street.push(rect(430, 426, 340, 34, "velvet"));
  // dining room: back wall, shelves, tables, a host setting up
  street.push(rect(410, 500, 290, 142, "glass"), lit([rect(410, 500, 290, 142, "light")]));
  for (const x of [455, 560]) {
    street.push(
      path(`M${x},500 V526`, "silhouette", {
        stroked: true,
        attrs: { d: `M${x},500 V526`, strokeWidth: 1.5 },
      }),
      path(`M${x - 10},534 Q${x},518 ${x + 10},534Z`, "silhouette")
    );
    lights.push(circle(x, 538, 22, "glow"));
    street.push(rect(x - 30, 604, 60, 5, "facade"), rect(x - 2, 609, 4, 31, "silhouette"));
  }
  street.push(rect(630, 528, 70, 3, "silhouette"), rect(630, 552, 70, 3, "silhouette"));
  for (let i = 0; i < 7; i++)
    street.push(rect(636 + i * 9, 514 - (i % 3) * 3, 6, 14 + (i % 3) * 3, "silhouette"));
  street.push(
    path("M601,640 L603,600 Q602,576 612,574 Q622,576 621,600 L623,640Z", "silhouette"),
    circle(612, 564, 8.5, "silhouette"),
    rect(628, 612, 72, 6, "facade"),
    rect(632, 618, 64, 24, "silhouette")
  );
  // neon wine glass in the window
  const neonGlass = "M450,516 H478 Q478,536 464,540 V552 M454,553 H474";
  street.push(
    path(neonGlass, "neon", {
      stroked: true,
      attrs: { d: neonGlass, strokeWidth: 2.4, fill: "none", strokeLinecap: "round" },
    })
  );
  // window frame, door
  const frame = "M410,500 H700 V642 H410Z M507,500 V642 M603,500 V642";
  street.push(
    path(frame, "trim", { stroked: true, attrs: { d: frame, strokeWidth: 6, fill: "none" } }),
    rect(400, 640, 310, 12, "trim"),
    rect(712, 500, 80, 158, "trim"),
    rect(722, 512, 60, 146, "glass")
  );
  lights.push(rect(722, 512, 60, 146, "light"));
  // awning: velvet and paper stripes with a scalloped edge
  for (let i = 0; i < 12; i++) {
    const x0 = 392 + i * 36;
    const lean = (i - 5.5) * 2.2;
    street.push(
      path(
        `M${x0},468 H${x0 + 36} L${r1(x0 + 36 + lean)},506 H${r1(x0 + lean)}Z`,
        i % 2 ? "velvet" : "awningAlt"
      )
    );
  }
  let scallop = "M378,505";
  for (let i = 0; i < 12; i++) scallop += ` Q${378 + i * 38 + 19},520 ${378 + (i + 1) * 38},505`;
  street.push(rect(386, 462, 440, 8, "silhouette"), path(`${scallop}Z`, "velvet"));
  if (night) street.push(...bookShapes(night.bookFill), ...tableShapes(night.tableFill));
  street.push(lit(lights));

  /* ── pavement: lamp, terrace, planters ── */
  const pavement: PaperShape[] = [
    rect(-640, 652, 2480, 52, "pavement"),
    rect(-640, 700, 2480, 8, "trim"),
  ];
  pavement.push(
    rect(316, 470, 7, 206, "ink"),
    path("M319,474 Q319,446 348,446", "ink", {
      stroked: true,
      attrs: { d: "M319,474 Q319,446 348,446", strokeWidth: 5, fill: "none" },
    }),
    path("M336,446 h24 l-4,22 h-16Z", "ink"),
    lit([circle(348, 462, 34, "glow"), rect(342, 452, 12, 14, "light")])
  );
  const bulbs: PaperShape[] = [];
  pavement.push(
    rect(1058, 470, 5, 190, "ink"),
    path("M824,474 Q942,520 1060,474", "ink", {
      stroked: true,
      attrs: { d: "M824,474 Q942,520 1060,474", strokeWidth: 1.4, fill: "none" },
    })
  );
  for (let i = 1; i < 10; i++) {
    const t = i / 10;
    const x = (1 - t) ** 2 * 824 + 2 * (1 - t) * t * 942 + t * t * 1060;
    const y = (1 - t) ** 2 * 474 + 2 * (1 - t) * t * 520 + t * t * 474 + 5;
    pavement.push(circle(x, y, 2.6, "trim"));
    bulbs.push(circle(x, y, 7, "glow"), circle(x, y, 2.6, "light"));
  }
  pavement.push(lit(bulbs));
  for (const x of [892, 1004]) {
    const chairs = `M${x - 40},620 V660 M${x - 30},620 V586 M${x - 30},630 H${x - 48} M${x + 40},620 V660 M${x + 30},620 V586 M${x + 30},630 H${x + 48}`;
    let canopy = `M${x - 62},566 Q${x},516 ${x + 62},566`;
    for (let i = 6; i > 0; i--) {
      const a = x - 62 + (i * 124) / 6;
      const b = a - 124 / 6;
      canopy += ` Q${r1((a + b) / 2)},574 ${r1(b)},566`;
    }
    pavement.push(
      path(chairs, "ink", { stroked: true, attrs: { d: chairs, strokeWidth: 2.4, fill: "none" } }),
      rect(x - 30, 622, 60, 5, "facade"),
      rect(x - 2, 540, 4, 118, "ink"),
      path(`${canopy}Z`, "velvet"),
      path(`M${x},529 L${x - 22},566 L${x + 22},566Z`, "awningAlt")
    );
  }
  for (const x of [836, 1084]) {
    pavement.push(rect(x - 18, 628, 36, 30, "trim"));
    for (let i = 0; i < 3; i++)
      pavement.push(
        sprig(x + between(-8, 8), 630, between(-125, -55), between(36, 56), "leaf", 13)
      );
  }

  if (night?.terraceBlocked) pavement.push(...terraceBlockShapes());
  if (night?.rain) sky.push(...rainShapes());

  /* ── road and the foliage that frames the street ── */
  const road: PaperShape[] = [rect(-640, 708, 2480, 120, "road")];
  for (let row = 0; row < 4; row++)
    for (let x = -620 + (row % 2) * 22; x < 1830; x += 44)
      road.push(
        shape("ellipse", { cx: x, cy: 724 + row * 22, rx: 18, ry: 6, opacity: 0.35 }, "pavement")
      );

  const frame2: PaperShape[] = [];
  for (const [x, n] of [
    [-440, 5],
    [40, 6],
    [1160, 6],
    [1640, 5],
  ] as const)
    for (let i = 0; i < n; i++)
      frame2.push(
        sprig(
          x + between(-30, 30),
          830,
          between(-130, -50),
          between(110, 190),
          i % 3 ? "leaf" : "leafAlt",
          between(26, 36)
        )
      );
  for (const x of [90, 1110])
    frame2.push(path(`M${x - 46},780 L${x - 38},830 H${x + 38} L${x + 46},780Z`, "trim"));

  return [
    { depth: 0.1, shapes: sky },
    { depth: 0.2, shapes: skyline("far", 470, 70, 200, 40, 90) },
    { depth: 0.3, shapes: skyline("mid", 520, 60, 180, 60, 120) },
    { depth: 0.5, shapes: street },
    { depth: 0.65, shapes: pavement },
    { depth: 0.8, shapes: road },
    { depth: 1, shapes: frame2 },
  ];
}
