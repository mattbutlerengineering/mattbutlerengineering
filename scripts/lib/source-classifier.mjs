/**
 * The PR-risk classifier loaded straight from `packages/agent-core/src`: no
 * install, no build, no stale dist. `merge-guard.mjs` runs in
 * the merge-queue reviewed-merge job, which holds the PAT and so installs nothing (#11232, #13628).
 *
 * Node strips the types itself (22.18+). The one gap is that the sources import
 * each other as `./x.js`, which the resolve hook points back at `./x.ts`. Both
 * files are dependency-free; `merge-guard-review.test.mjs` loads them on bare
 * node and fails if that stops being true.
 */

import * as nodeModule from "node:module";

const SRC = new URL("../../packages/agent-core/src/", import.meta.url).href;

function resolveTsSibling(specifier, context, nextResolve) {
  const isSibling =
    context.parentURL?.startsWith(SRC) && specifier.startsWith("./") && specifier.endsWith(".js");
  return nextResolve(isSibling ? specifier.replace(/\.js$/, ".ts") : specifier, context);
}

/**
 * @returns {Promise<null | {
 *   qualifiesForLowRiskFastPath: (files: readonly string[]) => boolean,
 *   reviewersForDiff: (files: readonly string[]) => string[],
 * }>} null when this Node cannot load the source
 */
export async function loadSourceClassifier() {
  let hooks;
  try {
    hooks = nodeModule.registerHooks({ resolve: resolveTsSibling });
    // @boundaries-ignore ADR-077 #13725: tracked cross-package import, pending extraction
    const { qualifiesForLowRiskFastPath, reviewersForDiff } = await import(
      `${SRC}pr-risk-classifier.ts`
    );
    return { qualifiesForLowRiskFastPath, reviewersForDiff };
  } catch {
    return null;
  } finally {
    hooks?.deregister();
  }
}
