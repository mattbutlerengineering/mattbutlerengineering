import { describe, expect, it } from "vitest";
import { needsNodeModules } from "../node-modules-guard.mjs";

describe("needsNodeModules (#10970)", () => {
  it.each([
    "pnpm test",
    "pnpm --dir scripts exec sh -c 'cd .. && vitest run a.test.mjs'",
    'bash -c "pnpm test"',
    'zsh -lc "cd x && pnpm test"',
    'eval "pnpm test"',
    "pnpm test:coverage",
    "pnpm run typecheck:all",
    "pnpm t",
    "npx -y vitest@3 run",
    "npm exec vitest",
    "env CI=1 pnpm test",
    "nohup pnpm test",
    "timeout -s KILL 60 pnpm test",
    "if pnpm test; then :; fi",
    'out="$(pnpm test 2>&1)"',
    "pnpm --dir /w exec node_modules/.bin/vitest run",
    "pnpm test -- -t install",
    "pnpm build --filter @mbe/cli...",
    "pnpm --dir /repo/scripts exec vitest run __tests__/a.test.mjs",
    "cd apps/hospitality && pnpm exec vitest run src/App.test.tsx 2>&1 | head",
    "CI=1 timeout 60 npx vitest run",
    "(pnpm typecheck 2>&1 | tail -3)",
    "out=$(pnpm test 2>&1)",
    "turbo run build",
    "python3 - <<'EOF'\nprint(1)\nEOF\npnpm exec vitest run",
    "pnpm test && pnpm install",
  ])("is true for a command that runs one: %j", (command) => {
    expect(needsNodeModules(command)).toBe(true);
  });

  it.each([
    // The command installs first, so the runner finds node_modules.
    "(pnpm bootstrap:worktree 2>&1 | tail -1) && pnpm build --filter @mbe/cli...",
    "pnpm bootstrap:worktree >/dev/null 2>&1; echo boot=$?; pnpm --dir x exec vitest run",
    "pnpm install --frozen-lockfile && pnpm test",
    // The runner is only mentioned.
    'grep -n -i "boundaries\\|vitest\\|pnpm test" SKILL.md',
    "cat vitest.config.mjs; cat package.json",
    "cat > cmp.py <<'EOF'\npnpm test\nEOF\npython3 -I cmp.py",
    'git commit -m "test: pnpm build"',
    "git log --oneline # pnpm test",
    "pnpm add -D vitest",
  ])("is false for %j", (command) => {
    expect(needsNodeModules(command)).toBe(false);
  });
});
