/**
 * In-page layout probe, run by the responsive audit at each viewport width.
 * Reports what a screenshot hides: horizontal overflow, clipped text, tap
 * targets under 44px on touch widths, and siblings in one row whose heights
 * differ. Serialised into the page, so it must not close over anything.
 */
export const RESPONSIVE_PROBE = () => {
  const vw = document.documentElement.clientWidth;
  const label = (el: Element) => {
    const cls = typeof el.className === "string" ? el.className.split(/\s+/)[0] : "";
    const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
    return `${el.tagName.toLowerCase()}${cls ? "." + cls : ""}${text ? ` "${text}"` : ""}`;
  };
  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const all = Array.from(document.body.querySelectorAll("*")).filter(visible);

  const pageOverflowPx = document.documentElement.scrollWidth - vw;

  const overflowing = all
    .filter((el) => el.getBoundingClientRect().right > vw + 1)
    .filter((el) => {
      // Skip descendants of a deliberately scrollable ancestor.
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === "auto" || ox === "scroll" || ox === "hidden") return false;
      }
      return true;
    })
    .slice(0, 8)
    .map((el) => `${label(el)} right=${Math.round(el.getBoundingClientRect().right)}`);

  const clippedText = all
    .filter((el) => {
      const s = getComputedStyle(el);
      return (
        el.children.length === 0 &&
        (el.textContent ?? "").trim() !== "" &&
        el.scrollWidth > el.clientWidth + 1 &&
        s.overflow !== "visible" &&
        s.textOverflow !== "ellipsis"
      );
    })
    .slice(0, 8)
    .map(label);

  // Links count: a page whose only controls are links (a menu, an expired hold) was still measured.
  const interactive = all.filter((el) =>
    el.matches("button, a[href], [role=button], input:not([type=hidden]), select, [role=tab]")
  );
  // A checkbox or switch hides its 1x1 input; the label around it is what a finger hits.
  const target = (el: Element) => {
    const r = el.getBoundingClientRect();
    const owner = r.width <= 1 && el instanceof HTMLInputElement ? el.labels?.[0] : undefined;
    return owner?.getBoundingClientRect() ?? r;
  };
  const small = vw <= 1024;
  const tapTargets = small
    ? interactive
        .filter((el) => {
          const r = target(el);
          // Text links and buttons may be narrow; only icon-only controls need 44px across.
          const hasText = (el.textContent ?? "").trim() !== "";
          return r.height < 44 || (!hasText && r.width < 44);
        })
        .slice(0, 12)
        .map((el) => {
          const r = target(el);
          return `${label(el)} ${Math.round(r.width)}x${Math.round(r.height)}`;
        })
    : [];

  // Controls that share a visual row (any nesting) should share a height.
  const CONTROL =
    "button, a[href].button, [role=button], input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, [role=tab]";
  // A control's row is its nearest flex/grid ancestor: controls in different page regions
  // (sidebar beside content) share a y-line but not a row. Segment buttons belong to their group.
  const rowOf = (el: Element) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const d = getComputedStyle(p).display;
      if (d === "flex" || d === "inline-flex" || d === "grid" || d === "inline-grid") return p;
    }
    return document.body;
  };
  const controls = all
    .filter((el) => el.matches(CONTROL))
    .filter((el) => !el.parentElement?.matches("[role=group], [role=radiogroup], [role=tablist]"))
    .map((el) => ({ el, r: el.getBoundingClientRect(), row: rowOf(el) }))
    .filter(({ r }) => r.height >= 20);
  const uneven: string[] = [];
  const used = new Set<Element>();
  // Absolutely placed controls (tables drawn to scale on a floor plan) are not laid out in rows.
  const inFlow = controls.filter(({ el }) => getComputedStyle(el).position !== "absolute");
  for (const a of inFlow) {
    if (used.has(a.el)) continue;
    const row = inFlow.filter(
      (b) => b.row === a.row && Math.abs(b.r.top + b.r.height / 2 - (a.r.top + a.r.height / 2)) < 6
    );
    row.forEach((b) => used.add(b.el));
    if (row.length < 2) continue;
    const hs = row.map((b) => Math.round(b.r.height));
    if (Math.max(...hs) - Math.min(...hs) >= 4)
      uneven.push(
        `row@y${Math.round(a.r.top)}: ${row.map((b) => label(b.el) + " h" + Math.round(b.r.height)).join(" | ")}`
      );
  }

  // ADR-094: a key cap is a picture of a key, so it may be smaller than the 12px floor.
  const smallText = all
    .filter((el) => el.closest("kbd") === null)
    .filter((el) => el.children.length === 0 && (el.textContent ?? "").trim() !== "")
    .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 12)
    .slice(0, 10)
    .map((el) => `${label(el)} ${getComputedStyle(el).fontSize}`);

  const controlHeights: Record<string, number> = {};
  for (const { r } of controls) {
    const h = String(Math.round(r.height));
    controlHeights[h] = (controlHeights[h] ?? 0) + 1;
  }

  // Content cut off inside a box that cannot scroll: a list taller than its fixed-height container.
  const clippedBox = all
    .filter((el) => {
      const s = getComputedStyle(el);
      const cuts = s.overflowY === "hidden" || s.overflowY === "clip";
      return (
        cuts &&
        el.children.length > 0 &&
        el.scrollHeight > el.clientHeight + 2 &&
        el.clientHeight > 40 &&
        el.clientHeight < window.innerHeight * 0.9
      );
    })
    .slice(0, 8)
    .map((el) => `${label(el)} ${el.scrollHeight}>${el.clientHeight}`);

  // ADR-086: two controls or cards that sit under 4px apart read as one thing. Joined controls
  // (ADR-073) share a group and are meant to touch.
  const boxed = (el: Element) => {
    const s = getComputedStyle(el);
    return (
      el.matches("button, input:not([type=hidden]), select, section") ||
      s.boxShadow !== "none" ||
      (parseFloat(s.borderTopWidth) > 0 && parseFloat(s.borderLeftWidth) > 0)
    );
  };
  const JOINED =
    '[role=group][class*="_group_"], [role=radiogroup], [role=tablist], [role=grid], table, nav';
  const overlap = (a1: number, a2: number, b1: number, b2: number) =>
    Math.min(a2, b2) - Math.max(a1, b1) > 4;
  // A button flush against its input is one control (a stepper, a search box).
  const attached = (a: Element, b: Element) =>
    (a.matches("input") && b.matches("button")) || (a.matches("button") && b.matches("input"));
  const touching: string[] = [];
  for (const parent of all) {
    if (parent.closest(JOINED)) continue;
    const kids = Array.from(parent.children).filter(
      (el) =>
        visible(el) && !/absolute|fixed|sticky/.test(getComputedStyle(el).position) && boxed(el)
    );
    for (const a of kids) {
      for (const b of kids) {
        if (a === b || attached(a, b)) continue;
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        const beside = overlap(ra.top, ra.bottom, rb.top, rb.bottom) ? rb.left - ra.right : -99;
        const below = overlap(ra.left, ra.right, rb.left, rb.right) ? rb.top - ra.bottom : -99;
        if ((beside > -1 && beside < 4) || (below > -1 && below < 4))
          touching.push(`${label(a)} + ${label(b)}`);
      }
    }
  }

  return {
    touching,
    clippedBox,
    pageOverflowPx,
    overflowing,
    clippedText,
    tapTargets,
    uneven: uneven.slice(0, 10),
    smallText,
    controlHeights,
    interactiveCount: interactive.length,
  };
};
