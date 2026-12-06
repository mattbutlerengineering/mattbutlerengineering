/**
 * One wrapper per visual suite: vitest parallelises across files, not within
 * one, and these cases are whole-image pixel loops. See
 * `fixtures/visual-defect-reproduction.mjs` for the cases themselves and
 * `scripts-coverage-exclusions.test.mjs` for the pass each wrapper runs in.
 */
import { describeDefectReproduction } from "./fixtures/visual-defect-reproduction.mjs";

describeDefectReproduction("hospitality");
