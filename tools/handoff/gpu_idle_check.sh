#!/usr/bin/env bash
# Report GPU state before a benchmark. The runner calls this inside gpu_lock.sh and
# pastes the output verbatim into the report's "GPU state" section.
#   exit 0  no compute process on the GPU
#   exit 2  other compute processes present (contended): the runner must stop unless its
#           brief sets allow_contended_gpu: true, and the report must list the processes
set -euo pipefail
nvidia-smi --query-gpu=name,driver_version,memory.used,memory.total,temperature.gpu,clocks.sm,utilization.gpu \
  --format=csv,noheader
apps="$(nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader 2>/dev/null || true)"
if [ -z "$apps" ]; then
  echo "GPU idle: no compute processes"
  exit 0
fi
echo "GPU contended: compute processes present"
while IFS=, read -r pid name mem; do
  cmd="$(ps -o cmd= -p "${pid// /}" 2>/dev/null | cut -c1-160 || true)"
  echo "  pid=${pid// /} mem=${mem# } name=${name# } cmd=${cmd}"
done <<< "$apps"
exit 2
