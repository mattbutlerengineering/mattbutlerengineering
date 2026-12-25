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

names=()
pids=()

for spec in "$@"; do
  name="${spec%%:*}"
  dockerfile="${spec#*:}"
  if [ -z "$name" ] || [ -z "$dockerfile" ] || [ "$name" = "$spec" ]; then
    echo "::error::malformed spec '$spec', expected <name>:<dockerfile>" >&2
    exit 2
  fi

  docker buildx build \
    --load \
    -f "$dockerfile" \
    -t "mbe-${name}-smoke:ci" \
    --cache-from "type=gha,scope=${name}" \
    --cache-to "type=gha,mode=max,scope=${name},ignore-error=true" \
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
