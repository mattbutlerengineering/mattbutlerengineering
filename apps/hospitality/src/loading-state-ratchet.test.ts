import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// ADR-057: three rules are held by this file. Each baseline lists the files that
// predate the rule and how many deviations each may still have. A baseline only
// ever shrinks: fix a file, then lower or delete its entry.

// Rule 1: a loading placeholder is announced, so every <Skeleton> sits inside a
// <SkeletonGroup> (role="status").
const BARE_SKELETON_BASELINE: Record<string, number> = {};

// Rule 2: a save, create or send is confirmed by a Toast, not an inline success
// Alert that stays on the page.
const SUCCESS_ALERT_BASELINE: Record<string, number> = {};

// Rule 3: a first load shows a Skeleton, not a spinner (which hides the layout).
// Spinner, PaperLoader and Progress stay only where the ADR table justifies them:
// LocalePicker (inline pending), TimeSlotPicker (branded guest wait),
// LaunchStagePanel (known length).
const NON_SKELETON_LOADER_BASELINE: Record<string, number> = {
  "components/LocalePicker/LocalePicker.tsx": 1,
  "components/booking-widget/TimeSlotPicker.tsx": 1,
  "components/venue-onboarding/LaunchStagePanel.tsx": 1,
};

// Rule 5: copy never shows a server reason (#12139/#12142 both fixed the same shape:
// `refusal.issues.map((i) => i.message).join(" ")` put the server's validation text
// straight into the UI instead of a house t() sentence).
const SERVER_REASON_JOIN_BASELINE: Record<string, number> = {};

// Rule 6: a list's "nothing here yet" branch also requires `!error`, so a failed
// load falls back to the default empty array without claiming there is nothing to
// show (RegularsClubPanel rendered "No members yet" on top of its own error Alert).
const UNGUARDED_EMPTY_WHILE_ERROR_BASELINE: Record<string, number> = {};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

/** Skeletons that are not nested inside a SkeletonGroup. */
function bareSkeletons(src: string): number {
  let depth = 0;
  let bare = 0;
  for (const [token] of src.matchAll(/<SkeletonGroup\b|<\/SkeletonGroup>|<Skeleton\b/g)) {
    if (token === "<SkeletonGroup") depth += 1;
    else if (token === "</SkeletonGroup>") depth = Math.max(0, depth - 1);
    else if (depth === 0) bare += 1;
  }
  return bare;
}

/** Alerts whose opening tag carries variant="success". */
function successAlerts(src: string): number {
  return (src.match(/<Alert\b[^<]{0,200}?variant="success"/g) ?? []).length;
}

/** Non-Skeleton loaders: Spinner, PaperLoader, Progress. */
function nonSkeletonLoaders(src: string): number {
  return (src.match(/<(?:Spinner|PaperLoader|Progress)\b/g) ?? []).length;
}

/** `issues.map(... .message ...).join(...)`: a server/zod issue list joined straight into copy. */
function rawIssueJoins(src: string): number {
  return (src.match(/\.issues\.map\([\s\S]{0,120}?\.message[\s\S]{0,120}?\)\.join\(/g) ?? [])
    .length;
}

/**
 * A `{ data: X = [], isLoading, error }` hook result whose "X is empty" ternary branch
 * has no `!error` guard: the default empty array then reads as "there is nothing here"
 * even when the load failed.
 */
function unguardedEmptyWhileError(src: string): number {
  let count = 0;
  const destructureRe =
    /const\s*\{\s*data:\s*(\w+)(?:\s*=\s*\[\])?\s*,[^}]*\berror\b[^}]*\}\s*=\s*use\w+\(/g;
  for (const m of src.matchAll(destructureRe)) {
    const list = m[1];
    const branchRe = new RegExp(`:\\s*(!error\\s*&&\\s*)?${list}\\.length === 0\\s*\\?`, "g");
    for (const bm of src.matchAll(branchRe)) {
      if (!bm[1]) count += 1;
    }
  }
  return count;
}

const files = sourceFiles(__dirname).map(
  (f) => [relative(__dirname, f), readFileSync(f, "utf8")] as const
);

function ratchet(
  title: string,
  count: (src: string) => number,
  baseline: Record<string, number>,
  hint: string
) {
  describe(title, () => {
    const found = files.map(([f, src]) => [f, count(src)] as const).filter(([, n]) => n > 0);

    it("no file has more deviations than its baseline", () => {
      const over = found
        .filter(([f, n]) => n > (baseline[f] ?? 0))
        .map(([f, n]) => `${f}: ${n} > ${baseline[f] ?? 0}`);
      expect(over, hint).toEqual([]);
    });

    it("baseline shrinks when a file is fixed", () => {
      const stale = Object.entries(baseline)
        .filter(([f, n]) => (found.find(([ff]) => ff === f)?.[1] ?? 0) < n)
        .map(([f]) => f);
      expect(stale, "lower or remove these baseline entries").toEqual([]);
    });
  });
}

ratchet(
  "ADR-057 loading placeholders are announced (ratchet)",
  bareSkeletons,
  BARE_SKELETON_BASELINE,
  "wrap new Skeletons in <SkeletonGroup>"
);

ratchet(
  "ADR-057 saves confirm with a Toast, not an inline success Alert (ratchet)",
  successAlerts,
  SUCCESS_ALERT_BASELINE,
  "confirm a save, create or send with useToast; see ADR-057"
);

ratchet(
  "ADR-057 copy never joins a server issue list into UI text (ratchet)",
  rawIssueJoins,
  SERVER_REASON_JOIN_BASELINE,
  "map the refusal to a house t() sentence instead; see ADR-057 rule 5"
);

ratchet(
  "ADR-057 first loads use a Skeleton, not a spinner (ratchet)",
  nonSkeletonLoaders,
  NON_SKELETON_LOADER_BASELINE,
  "use Skeleton inside SkeletonGroup for a first load; see ADR-057"
);

ratchet(
  "a list's empty-state branch also requires !error (ratchet)",
  unguardedEmptyWhileError,
  UNGUARDED_EMPTY_WHILE_ERROR_BASELINE,
  "guard the `X.length === 0` empty branch with `!error &&` so a failed load doesn't claim there's nothing there"
);
