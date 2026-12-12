#!/usr/bin/env bash
# Serialize every GPU-touching command across agents: gpu_lock.sh <command...>
# One RTX 5090 is shared by validator itests and runner benchmarks; two sims at
# once skew timings and can OOM. Waits up to GPU_LOCK_TIMEOUT seconds (default 3600).
set -euo pipefail
LOCK="${GPU_LOCK_FILE:-$HOME/changelog/.gpu.lock}"
mkdir -p "$(dirname "$LOCK")"
exec 9>"$LOCK"
if ! flock -w "${GPU_LOCK_TIMEOUT:-3600}" 9; then
  echo "gpu_lock: timed out waiting for $LOCK" >&2
  exit 75
fi
echo "gpu_lock: acquired $LOCK (pid $$) $(date -Is)" >&2
"$@"
