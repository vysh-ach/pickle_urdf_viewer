# <Experiment title>

<!-- The runner fills every section from the benchmark JSON. The orchestrator rejects a
     report with a missing or empty section. Write "none" when a section genuinely has
     nothing; never delete it. Numbers come from the JSON only, never from memory. -->

## Summary
One paragraph: what was measured, the headline numbers, and whether the acceptance
thresholds in the brief were met (quote them).

## Setup
- Task / attempt: `<task_id>/<attempt_id>`. Brief digest: `<sha256>`.
- Code under test: `HEAD <commit>`, integration patch `<sha256>`, worktree `<path>`.
- Browser + version, URL. Model: `<path>` (sha256 `<…>`).
- Interpreter: `<absolute path>` (version).

## Hardware and driver
GPU, driver, CPU, RAM, OS / kernel. Paste the `nvidia-smi` line from `gpu_idle_check.sh`.

## Software versions
Browser and Playwright versions, three.js / urdf-loader versions from index.html,
Python. Attach `uv pip freeze` or the equivalent as an artifact and give its sha256.

## GPU state
The verbatim `tools/handoff/gpu_idle_check.sh` output from immediately before each run, and its
exit code. If contended, list the processes and state whether the brief allowed it.

## Cache state
Cold or warm for each run. For cold runs, say exactly which caches were cleared (paths) and on
whose approval. For warm runs, give how many warm-up runs preceded them.

## Commands
The exact commands, in order, copy-pasteable, with cwd and environment variables.

## Results
Raw tables, one row per run, with units in the headers.

| run | metric_a (s) | metric_b | … |
|---|---|---|---|

## Run-to-run variance
At least 3 runs per condition: mean, min, max and stddev per metric. With fewer than 3 runs,
say why.

## Caveats
Everything that limits how far these numbers can be trusted: contention, thermals, background
load, cache uncertainty, missing runs, deviations from the brief. The orchestrator's ledger
quotes these sentences verbatim.

## Artifacts
| path | bytes | sha256 |
|---|---|---|
