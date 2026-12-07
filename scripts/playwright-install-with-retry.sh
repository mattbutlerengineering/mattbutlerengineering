#!/usr/bin/env bash
# Install Playwright's Chromium and its system packages. Used by every
# Playwright install in e2e.yml.
#
# Downloading the browser and installing the OS libraries are two different jobs
# with two different failure modes, and `playwright install --with-deps` coupled
# them. The download needs no apt at all, while apt fails two ways: a runner
# whose index cannot locate Playwright's font packages exits 100 fast (#10091),
# and a dead mirror hangs with no bound, so the coupled step ran until the job's
# 30-minute timeout. Measured over the 414 e2e.yml runs in the 7 days to
# 2026-12-07, this step is 19s at the median (p75 24s, p90 33s) but one
# execution reached 284s. ci.yml's storybook install took the same split on
# 2026-12-05 (#10949): its mean fell 45.8s -> 22.1s and its max 421s -> 36s over
# 40 then 38 executions, with the median unmoved at 19 -> 20s.
#
# So the browser, which the tests cannot run without, is downloaded on its own,
# each attempt bounded, and the script still fails if the retry fails. The
# libraries keep #10091's refreshed-index retry, but the whole apt phase sits
# inside one time box and a miss warns instead of failing. Nothing is skipped: a
# library that really is missing fails the test run below, where it is
# diagnosable, instead of this step waiting out a dead mirror. One box covers
# both apt attempts and the index refresh, because two separately bounded
# attempts would still add up past the tail this bounds. Pinned by
# scripts/__tests__/e2e-playwright-install-retry.test.mjs.
set -uo pipefail

if ! timeout -k 10 300 npx playwright install chromium; then
  echo "browser download attempt 1 failed or timed out; retrying..."
  sleep 10
  if ! timeout -k 10 300 npx playwright install chromium; then
    echo "::error::the Playwright browser download failed after 2 attempts (#10091)"
    exit 1
  fi
fi

if ! timeout -k 10 120 bash -c 'npx playwright install-deps chromium || { echo "OS-library install failed; refreshing the apt index and retrying... (#10091)"; sudo apt-get update; npx playwright install-deps chromium; }'; then
  echo "::warning::playwright install-deps chromium did not finish inside its 120s time box; relying on the runner image's preinstalled libraries"
fi

exit 0
