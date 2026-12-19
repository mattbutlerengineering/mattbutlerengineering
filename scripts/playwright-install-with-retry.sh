#!/usr/bin/env bash
# Install Playwright's Chromium. Used by every Playwright install in e2e.yml.
#
# The BROWSER only. `playwright install --with-deps` does two unrelated things,
# and this script has never run them coupled: the download needs no apt, while
# apt fails two ways: a runner whose index cannot locate Playwright's font
# packages exits 100 fast (#10091), and a dead mirror hangs with no bound, so
# the coupled step ran toward the job's timeout. Measured over the FULL
# population of e2e.yml runs in the 7 days to 2026-12-07 (735 step executions
# over 414 runs, 7.38d): p50 20s, p75 26s, p90 36s, and 14 executions over 120s
# to a max of 553s. ci.yml's storybook install took the same split on
# 2026-12-05 (#10949): its mean fell 45.8s -> 22.1s and its max 421s -> 36s over
# 40 then 38 executions, with the median unmoved at 19 -> 20s.
#
# The apt phase is gone too, as of #11423's rule: Playwright's `install-deps`
# installs nine FONT packages plus a handful of libraries the ubuntu-latest
# image already ships, and fonts only matter where pixels are compared. All
# three suites this script serves assert behaviour: hospitality `testIgnore`s
# visual.spec.ts and chat-visual.spec.ts, marketing `testIgnore`s
# visual.spec.ts, and gen has no pixel spec at all, so none of the three
# compares a screenshot against a baseline. Measured on shard 3 of run
# 49253394313 (job 151525847429, 2026-12-14): the whole 37s step was 7s of
# browser download and ~28s of apt that reported its libraries "already the
# newest version". Across the three install sites that is ~66 billed min/day.
# Pinned by scripts/__tests__/playwright-install-font-scope.test.mjs, which
# fails if any of the three suites starts collecting a pixel assertion -- the
# signal to put the fonts back rather than to widen an ignore list.
#
# Nothing is skipped: a library that really is missing fails the test run below,
# where it is diagnosable, instead of this step waiting out a dead mirror. The
# browser, which the tests cannot run without, is downloaded on its own, each
# attempt bounded, and the script still fails if the retry fails. Pinned by
# scripts/__tests__/e2e-playwright-install-retry.test.mjs.
set -uo pipefail

# All three suites use Playwright's default headless Chromium, not a branded
# channel or headed mode. `--only-shell` downloads chromium-headless-shell and
# FFmpeg while skipping the unused full Chrome binary (#12722).
if ! timeout -k 10 300 npx playwright install chromium --only-shell; then
  echo "browser download attempt 1 failed or timed out; retrying..."
  sleep 10
  if ! timeout -k 10 300 npx playwright install chromium --only-shell; then
    echo "::error::the Playwright browser download failed after 2 attempts (#10091)"
    exit 1
  fi
fi

exit 0
