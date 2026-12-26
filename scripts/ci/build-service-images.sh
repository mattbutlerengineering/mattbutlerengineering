#!/usr/bin/env bash
#
# Build the `Container Checks` service images concurrently.
#
# Each image is an independent `docker buildx build` with its own GHA cache
# scope, so nothing forces them to run one after another -- but GitHub Actions
# steps cannot overlap, so three consecutive build steps added their durations
# up (measured 93 + 104 + 190 = 387s of a 470s job, #13104). Running them as
# background jobs of ONE step overlaps the network-bound parts, and a single
# BuildKit instance additionally dedupes the stages the Dockerfiles share.
#
# The hazard of a `&`/`wait` rewrite is a swallowed failure, which would let a
# broken image reach DigitalOcean behind a green `CI Gate`. So every build's
# own exit status is collected through `wait <pid>` and any non-zero one fails
# this script. Pinned by scripts/__tests__/ci-container-parallel-build.test.mjs.
#
# Usage: build-service-images.sh <name>:<dockerfile> [<name>:<dockerfile> ...]
#   Builds `mbe-<name>-smoke:ci` from <dockerfile> under cache scope <name>.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "::error::build-service-images.sh needs at least one <name>:<dockerfile> spec" >&2
  exit 2
fi

log_dir="${RUNNER_TEMP:-/tmp}/service-image-builds"
mkdir -p "$log_dir"

# PUBLISH the layer cache from `main` only; READ it everywhere.
#
# GitHub scopes an Actions cache to the ref that wrote it, and a
# `pull_request` run writes `refs/pull/<n>/merge`. No other pull request and
# not `main` can ever read that entry, so `--cache-to` on a PR run buys only
# that one PR's later pushes -- and it is paid for twice: once in the
# `exporting to GitHub Actions Cache` phase (40.2s, 50.1s, 142.5s and 148.6s
# for the slowest of the three concurrent builds on the four cache-miss runs
# measured in jobs 160483902113, 160455964918, 160471487871 and 160482237727),
# and again out of the repository's shared 10 GB cache budget, whose eviction
# is already visible: job 160482237727 imported a manifest and then failed to
# pull what it pointed at -- `#14 [builder 5/8] RUN pnpm install ... ERROR:
# blob sha256:fd446cf...: not found` -- and rebuilt from scratch for 491s.
#
# `--cache-from` is NOT conditional. The read is the half that makes a PR
# build fast, and `main`'s entry serves every ref. Pinned by
# scripts/__tests__/ci-container-parallel-build.test.mjs.
if [ "${GITHUB_REF:-}" = "refs/heads/main" ]; then
  publish_cache=1
else
  publish_cache=0
fi

names=()
pids=()

for spec in "$@"; do
  name="${spec%%:*}"
  dockerfile="${spec#*:}"
  if [ -z "$name" ] || [ -z "$dockerfile" ] || [ "$name" = "$spec" ]; then
    echo "::error::malformed spec '$spec', expected <name>:<dockerfile>" >&2
    exit 2
  fi

  cache_to_args=()
  if [ "$publish_cache" -eq 1 ]; then
    cache_to_args=(--cache-to "type=gha,mode=max,scope=${name},ignore-error=true")
  fi

  docker buildx build \
    --load \
    -f "$dockerfile" \
    -t "mbe-${name}-smoke:ci" \
    --cache-from "type=gha,scope=${name}" \
    "${cache_to_args[@]+"${cache_to_args[@]}"}" \
    . >"${log_dir}/${name}.log" 2>&1 &

  pids+=("$!")
  names+=("$name")
done

# Wait on each build individually: `wait` with no argument discards the
# statuses, which is exactly the swallowed failure this script must not have.
failed=()
for i in "${!pids[@]}"; do
  if ! wait "${pids[$i]}"; then
    failed+=("${names[$i]}")
  fi
done

for name in "${names[@]}"; do
  echo "::group::build-service-images: ${name}"
  cat "${log_dir}/${name}.log" || true
  echo "::endgroup::"
done

if [ "${#failed[@]}" -gt 0 ]; then
  echo "::error::service image build failed: ${failed[*]}" >&2
  exit 1
fi

echo "PASS: built ${#names[@]} service images in parallel (${names[*]})"
