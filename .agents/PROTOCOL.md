# Development agent protocol (urdf_viewer_profile)

Read this file completely before starting any work. It is this repo's copy of the digital twin
protocol (`~/pickle/research/digitaltwin/.agents/PROTOCOL.md`, the `dt_kitless_profile`
effort), retargeted to pickle_urdf_viewer. Where the two differ, this file wins.

## 1. Boundary and root

These agents build ONE product: the URDF viewer in this repo. They are development tooling,
not part of the product. Never add a multi-agent system inside the application.

| Name | Path | Holds |
|---|---|---|
| git root = effort root | `/home/vyshnav/pickle_urdf_viewer` | the product, plus `.agents/`, `.claude/`, `plans/`, `tools/handoff/`, `handoffs/`. Run `tools/handoff/ht` from here. |

- **Path convention.** Every path in a brief's allowed paths, in a handoff's `changes` and in a
  plan pack is relative to the repo root (e.g. `src/loader/urdf.py`, `plans/01-phase1.md`).
- In a worktree `/home/vyshnav/wt-uv/<task_id>`, the same relative paths apply.
- Other repos (e.g. `~/pickle/urdf-generator`, `~/pickle/research`) are read-only references.
  Never edit them; read sample URDFs and meshes from them only by absolute path.

## 2. Roles and concurrency

| Role | Profile | Model / effort | Concurrency |
|---|---|---|---|
| Orchestrator (planner + coordinator) | main Claude Code window, `/urdf_viewer_profile` | the session model | exactly one |
| coder | `.claude/agents/coder.md` | opus / medium | up to 4 at once, each in its own worktree |
| validator | `.claude/agents/validator.md` | sonnet / medium | 1 |
| runner | `.claude/agents/runner.md` | sonnet / low | 1 |

- Only the orchestrator spawns agents. Workers (coder, validator, runner) never spawn agents.
- Only the orchestrator decides acceptance. A worker never marks its own work accepted.
- **Commits** (rulings 2-4): workers never commit. At phase close the orchestrator commits and
  pushes as vyshnav (the repo's git identity), one-line messages, no Claude trailers. See
  `.agents/rules/no-agent-commits.md`.
- The sealed plan pack (`handoffs/plan-pack/<attempt>/handoff.json`) is the only source of plan references.
  - Plans live in `plans/NN-*.md` and are never edited after sealing.
  - Changes go into a superseding plan pack whose `parent_plan_pack_sha256` is the old digest.
- Human rulings live in `.agents/rules/human-rulings.md`. They are append-only and dated, and they override plans.

## 3. Assignment brief (a worker starts nothing without all nine fields)

1. `task_id`: stable and path-safe (e.g. `p1-urdf-parse`). It names the worklog and handoff directories.
2. `objective`: one paragraph describing what done means.
3. `plan reference + SHA-256`: the plan file and its digest from the verified plan pack.
4. `allowed paths`: repo-relative, with exclusive ownership. Anything outside them goes back to the orchestrator.
5. `worktree + base`: absolute worktree path, `HEAD` commit, and the integration-patch SHA-256 plus baseline manifest path (see the rule file).
6. `dependencies`: digests of prior handoffs this work consumes.
7. `required tests`: exact commands, with absolute interpreter paths and a `cwd`, that the orchestrator will re-run.
8. `acceptance criteria`: numbered, each checkable by a command or an inspection.
9. `parent handoff + correction context`: on a correction, the failed digest and the concrete defects.

If a field is missing, ask the orchestrator; do not invent it. If a shared contract is not
frozen, propose it to the orchestrator rather than picking one silently.

## 4. Interpreters and gates (`.agents/roles.json`)

- Interpreter: `/home/vyshnav/.venvs/urdf-viewer/bin/python` (pytest, ruff, numpy, scipy,
  trimesh, fast_simplification, playwright). Browser runs use Playwright with the system Chrome
  (`channel="chrome"`); no browser download.
- Serve the page with `python3 -m http.server <port>` from the repo (or worktree) root; pick a
  free port per agent, and stop the server you started.
- Every test command in a brief or handoff spells out the interpreter path in full.
- `gates.suite` and `gates.lint` are the commands the orchestrator re-runs on the integrated
  tree; their test count is tracked in the ledger.
- GPU-touching commands (rendering, windowed or headless GL/WebGL runs, browser-driven
  screenshots with a GPU) always run as `tools/handoff/gpu_lock.sh <cmd>`.
  - The lock file `~/changelog/.gpu.lock` is shared with the digitaltwin and isaacsim efforts,
    because it is the same GPU.
- Coders never run GPU commands. The validator and runner do, and only under the lock.
  - Exception: spike packages whose brief sets `gpu_probe: true`, with a timeout of 600 s or less.
- Test naming: unit tests must run headless and are named `test_*`; anything that opens a
  window or a GL context is named `*probe*`, `*smoke*` or `*_gputest*` and is never collected
  by the default suite.

## 5. Working documents

Follow `.agents/rules/subagent-working-docs.md`. Live worklogs go in
`~/changelog/pickle_urdf_viewer/worklogs/<agent-name>/<task_id>.md`. Freeze them into the
attempt directory with `tools/handoff/ht snapshot` before sealing.

## 6. Handoffs and canonical hashing

- Tool: `tools/handoff/ht` runs `handoff_tool.py` with pinned `rfc8785==0.1.4` (needs `uv`). Never compute a digest any other way. Never substitute `json.dumps(sort_keys=True)`.
- `payload_sha256 = SHA-256(RFC 8785 canonical bytes of payload)`. The envelope never hashes itself.
- Layout, under the repo root:
  - `handoffs/<task_id>/<attempt_id>/handoff.json`;
  - next to it, `working-doc.md` and any JSON logs or reports;
  - `handoffs/INDEX.jsonl`, appended by the tool.

  `handoffs/` is gitignored.
- Schemas:
  - `coding-handoff-v1` for coder, validator and runner;
  - `plan-pack-v1` for the orchestrator's plan pack.
- Required coding fields are enforced by the tool; see `REQUIRED_CODING` in `tools/handoff/handoff_tool.py`. Every entry in `changes` carries the SHA-256 of the resulting file. Every entry in `artifacts` carries byte size and SHA-256.
- Agents pass each other **only** `handoff path + payload_sha256`. The receiver runs `tools/handoff/ht verify <attempt_dir>` before reading anything else from it.
- What SHA-256 proves: the bytes are the ones declared, and the chain of custody runs through `parent_handoff_sha256`. It is not encryption, it says nothing about who wrote the bytes, and it does not prove the code is correct. Correctness comes from the orchestrator's re-runs and the validator's tests.
- Status must be honest:
  - `completed` means every acceptance criterion is met with evidence, and every declared test has status `pass`;
  - `needs_correction` means you found a gap yourself;
  - `blocked` names the missing dependency.
- Never fabricate a result. A test that did not run is `not_run`.
- Private data stays out of handoffs: large meshes, screenshots over a few MB and chain-of-thought are referenced by path and hash, never embedded.

## 7. Orchestrator verification (each step must pass)

1. `tools/handoff/ht verify <attempt> --worktree <wt> --allowed <owned paths> --baseline <manifest> --run-tests`.
2. Confirm `plan_refs` digests match the verified plan pack.
3. Read the actual diff in the worktree.
4. Run `gates.suite` and `gates.lint` on the integrated tree, not only the worker's scope. Compare the test count with the last ledger entry.
5. Accept only on VERIFIED plus the orchestrator's own passing re-run. Then:
   - apply the diff to the main working tree (uncommitted);
   - append to `plans/LEDGER.md` and `~/changelog/pickle_urdf_viewer/CHANGELOG.md`;
   - write `~/changelog/pickle_urdf_viewer/sessions/<task_id>-<attempt>.json`.

## 8. Corrections

1. A rejection produces a correction brief. It carries the failed `payload_sha256`, reproduction steps, expected behavior and the unmet criteria.
2. The worker writes a **new** attempt directory with `parent_handoff_sha256` set to the failed digest.
3. Old attempts are never edited; the tool refuses to write into them.
4. If the plan itself was wrong, the orchestrator issues a superseding plan pack.

## 9. Safety invariants

- **Irreversible or paid operations run only when the brief names them as approved by the human, and are never auto-retried when interrupted** (list in `roles.json` → `irreversible_operations`).
- **Never** run `git stash`, `git reset --hard`, `git commit --amend`, `git rebase`, a force-push, or `git checkout -- <path>` on the main working tree. Workers never `git add`/`commit`/`push`; the orchestrator does so only at phase close (rulings 3-4).
- **Never hand-edit sample URDFs or meshes** taken from other repos; copy them into a fixture path the brief allows if a test needs them.
- **Never kill or disturb processes you did not start.** The GPU on this desktop is shared. Record the contention instead.
- A green unit suite is not readiness. Headless tests, local GPU/visual runs and real-robot URDF checks are separate evidence tiers, and are reported separately.
