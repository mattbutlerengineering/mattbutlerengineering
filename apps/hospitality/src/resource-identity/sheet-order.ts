import { RESOURCE_IDS, type ResourceId } from "./registry.js";

/** A fixed seed: testers see the same order on every load, and the answer key stays valid. */
const SHUFFLE_SEED = 21;

/** mulberry32: a tiny seeded generator, enough for a stable shuffle. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The 21 resources in a fixed shuffled order (never the registry order, which hints at families). */
export function sheetOrder(): readonly ResourceId[] {
  const random = seededRandom(SHUFFLE_SEED);
  const order = [...RESOURCE_IDS];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = order[i] as ResourceId;
    order[i] = order[j] as ResourceId;
    order[j] = a;
  }
  return order;
}
