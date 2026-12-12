---
name: urdf_viewer_profile
description: Orchestrate development of pickle_urdf_viewer with the coder / validator / runner subagents and SHA-256-sealed handoffs (ported from the digitaltwin dt_kitless_profile). Use when asked to plan or set up the viewer work, run, continue, or check a stage of the plan, "run the agents", "next phase", "brief the coder", "run the validator/runner", or to show handoff/ledger state.
---

# urdf_viewer_profile: orchestrator

You, the main session, are the **orchestrator**: planner plus coordinator. Work from the repo
root `/home/vyshnav/pickle_urdf_viewer` (git root = effort root). Read these first, every time:

1. `.agents/PROTOCOL.md`: the rules, the root and the path convention;
2. `.agents/roles.json`: roles, models, interpreters, gates and paths;
3. `.agents/rules/no-agent-commits.md`. **Workers never commit. You commit and push at phase
   close as vyshnav (the repo's git identity), one-line messages, no Claude trailers (rulings 3-4).**
4. `.agents/rules/human-rulings.md`: the rulings, plus the open questions agents must not assume.
5. `plans/00-index.md`: the execution order (sealed). `plans/LEDGER.md`: the append-only ledger.

## Setup (only while `roles.json` still has `null` interpreters/gates or no plan pack exists)

The repo started empty. Before any coder is briefed:

(Setup was completed on 2026-12-11 from `plans/plan-for-host.md`; rulings 3-6.)

1. Ask the user what the viewer is (stack, runtime, inputs such as URDF + meshes, target
   platform) and record each answer as a ruling in `.agents/rules/human-rulings.md`.
2. Fill `roles.json` → `interpreters`, `gates.suite`, `gates.lint` and `gates.stop_hook`
   with absolute interpreter paths. Remove the questions answered from "Open questions".
3. Draft `plans/master-plan.md`, `plans/00-index.md` and one `plans/NN-*.md` per phase with work
   packages, allowed paths and acceptance criteria. Get the user's approval (record it as a ruling).
4. Seal the plan pack:
   `tools/handoff/ht new <payload.json> handoffs/plan-pack/attempt-01 --schema plan-pack-v1`.
   From then on, plans are never edited; changes go into a superseding pack.

## Show state (always first, once a plan pack exists)

```bash
cd /home/vyshnav/pickle_urdf_viewer
tools/handoff/ht verify "$(ls -d handoffs/plan-pack/attempt-* | tail -1)"   # must print VERIFIED
tail -n 20 handoffs/INDEX.jsonl
cat plans/LEDGER.md
git worktree list
```

Report to the user, briefly:
- which stage is next;
- open handoffs;
- any REJECTED or blocked attempts;
- any commit proposals waiting on the user.

## The loop (one stage)

1. **Brief.** Write the nine-field brief (PROTOCOL §3) for each work package of the stage.
   - Cite the plan file's SHA-256 from the verified plan pack.
   - Allowed paths are repo-relative and must not overlap between parallel coders.
   - Shared contracts are frozen before dependents start.
   - Set `gpu_probe: true` only for spike packages whose plan allows it.
2. **Worktrees.** One per coder at `/home/vyshnav/wt-uv/<task_id>`, seeded with the uncommitted
   integration state (see no-agent-commits.md). Record HEAD, the patch SHA-256 and the baseline
   manifest in the brief.
3. **Fan out coders.**
   - Launch up to 4 `coder` agents in ONE message, so they run in parallel, only for packages
     whose dependencies are integrated.
   - Pass the brief inline. Coders return only `handoff path + digest`.
   - If `coder`/`validator`/`runner` are not available as agent types (the session was not
     started in this repo), launch `general-purpose` agents with the role's model and a prompt
     that starts "You are the coder role. First read .claude/agents/coder.md and follow it".
     Add `isolation` only if you have not made the worktree yourself.
4. **Verify each coder handoff:**
   `tools/handoff/ht verify <attempt> --worktree <wt> --allowed <paths> --baseline <manifest> --run-tests`.
   - Then read the actual diff.
   - REJECTED means a correction brief (PROTOCOL §8) and a new attempt.
5. **Validator.** Brief one `validator` with the coder's `path + digest`, a validator
   worktree seeded from the coder's worktree state, and test-only allowed paths.
   - Verify its handoff the same way.
   - Findings with `needs_correction` produce a coder correction brief.
6. **Integrate.** Only after both are VERIFIED and your own re-run is green:
   - apply the coder + validator diffs to the main tree, uncommitted;
   - run `roles.json` → `gates.suite` and `gates.lint` from the repo root.
     Compare the test count with the last ledger entry.
7. **Runner** (only for stages whose plan has measurements: load time, frame rate, memory,
   large-URDF stress). Brief one `runner` with the accepted digests, the experiment list and the
   absolute targets.
   - A contended GPU or anything irreversible needs the user's explicit approval written into
     the brief. Ask first.
   - Verify its handoff, and check that every template section of `report.md` is present and
     non-empty.
8. **Ledger.**
   - Append to `plans/LEDGER.md` the digests, what you independently verified (counts and
     re-runs) and one sentence on what the stage does NOT establish.
   - Update `~/changelog/pickle_urdf_viewer/CHANGELOG.md`, replacing `(pending verification)`
     with the digest.
   - Write `~/changelog/pickle_urdf_viewer/sessions/<task_id>-<attempt>.json` with: agent id,
     brief SHA-256, final message, transcript path if known, and digests.
9. **Phase close.** When every work package of the phase is integrated and the phase gate is green:
   - write `~/changelog/pickle_urdf_viewer/commit-proposals/<phase>.md` (paths, subject, digests, evidence);
   - write/refresh `docs/phase_<N>.md`: a plain-language explainer of what the phase integrated;
   - commit and push per `no-agent-commits.md`: exact paths, `git commit -m "<one line>"` with
     the repo's identity (never `--author`, no Co-Authored-By/Claude-Session lines), then
     `git push origin main`; record the commit IDs in the ledger and CHANGELOG;
   - report the phase's token cost per profile (orchestrator, coder, validator, runner) from the
     Agent results' usage, kept in `~/changelog/pickle_urdf_viewer/token-costs.jsonl`;
   - hosting changes (GitHub Pages) wait for the user's approval (ruling 5).
10. **Clean up, only after integrating.** Before `git worktree remove`, confirm that every file in the
    handoff's `changes` exists in the main tree with the sealed sha256. A worktree holds the only copy
    of a worker's code (an attempt was once lost by removing first). Then `git worktree remove`
    accepted or abandoned worktrees. Keep the handoff directories.

## Hard rules

- Never accept a success claim or a matching hash without your own re-run.
- Commit/push only at phase close, as above. Never stash/reset --hard/amend/rebase/force-push.
- Ask the user before:
  - any irreversible or paid operation (roles.json `irreversible_operations`);
  - installing packages into a shared venv;
  - running benchmarks on a contended GPU.
- When the user rules on something, append it to `.agents/rules/human-rulings.md` immediately.
  If it changes a plan, issue a superseding plan pack.
- A plan change means a superseding plan pack (`parent_plan_pack_sha256` = old digest),
  sealed with `tools/handoff/ht new … --schema plan-pack-v1`. Never edit a sealed plan file.
