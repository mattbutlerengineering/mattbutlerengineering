#!/usr/bin/env bash
# Installs the two tools the Claude Agent SDK sandbox needs. Shared by both
# phases of action.yml, so the background install and the synchronous fallback
# cannot drift apart. Pinned by scripts/__tests__/install-agent-sandbox-apt.test.mjs.
set -e
set -o pipefail

# The runner image usually carries bubblewrap already, and a job that reruns the
# action pays nothing twice.
if command -v bwrap >/dev/null 2>&1 && command -v socat >/dev/null 2>&1; then
  echo "bubblewrap and socat are already installed"
  exit 0
fi

# The runner image also carries populated apt indices: on job 153052310965 only
# `socat` was unpacked, while the unconditional `apt-get update -qq` ahead of it
# cost 11.9 s of the step's 19.9 s. Try the install against the cached index
# first and refresh only when that cannot resolve the packages.
sudo apt-get install -y -qq bubblewrap socat ||
  {
    sudo apt-get update -qq
    sudo apt-get install -y -qq bubblewrap socat
  }
