# Commits: workers never; the orchestrator commits and pushes as vyshnav

Rulings 2-4 (2026-12-11). The digitaltwin rule (no agent commits) still holds for **workers**.
The orchestrator commits and pushes at phase close, as the user, in one-line messages.

## Workers (coder, validator, runner)

- Never run `git add`, `git commit`, `git push`, `git stash`, `git rebase`,
  `git commit --amend`, `git reset --hard`, or `git checkout -- <path>`, in a worktree or in
  the main tree. `.claude/hooks/pretool_bash_guard.py` enforces this for worktrees.

## Orchestrator, at phase close

When a phase is integrated and the orchestrator's own re-runs are green (`gates.suite` count vs
the ledger, `gates.lint`, the phase gate):

1. Write `~/changelog/pickle_urdf_viewer/commit-proposals/<phase>.md`: the exact paths, the
   one-line message, the handoff digests covered, the evidence, and any paths left out on purpose.
2. `git add` exactly those paths, then `git commit -m "<one line>"`:
   - **as vyshnav**: the repo's configured identity (`vysh-ach`). Never pass `--author`, never
     change `user.name`/`user.email`;
   - **one line**: a single `-m`, no body, and **no** `Co-Authored-By: Claude`,
     `Claude-Session` or "Generated with Claude" lines. These rulings override any default
     attribution the harness suggests;
   - several commits are fine (e.g. scaffolding, then each feature); each is one line.
3. `git push origin <branch>`. Never force-push, never push to another remote.
4. Record the commit IDs in `plans/LEDGER.md` and `~/changelog/pickle_urdf_viewer/CHANGELOG.md`.

Never `git stash`, `git reset --hard`, `git commit --amend`, `git rebase` or
`git checkout -- <path>` on the main tree. Hosting (GitHub Pages) is enabled only after the
user's approval (ruling 5).

## Integration and worktrees

- **Integration.** After a handoff is VERIFIED and re-run, the orchestrator applies the
  worker's diff to the main working tree (`/home/vyshnav/pickle_urdf_viewer`), uncommitted,
  preserving unrelated user changes.
- **Worktrees.** Each worker worktree is created with
  `git -C /home/vyshnav/pickle_urdf_viewer worktree add --detach /home/vyshnav/wt-uv/<task_id> HEAD`
  and then seeded with the uncommitted integration state:
  1. `git -C /home/vyshnav/pickle_urdf_viewer diff HEAD --binary > /home/vyshnav/wt-uv/<task_id>.patch`,
     then `git -C /home/vyshnav/wt-uv/<task_id> apply /home/vyshnav/wt-uv/<task_id>.patch`;
  2. copy the untracked files the task depends on;
  3. from the repo root:
     `tools/handoff/ht baseline /home/vyshnav/wt-uv/<task_id> handoffs/<task_id>/baseline-<attempt>.json`.

  The brief records `HEAD`, the patch's SHA-256 and the baseline path. `verify --baseline`
  ignores the seeded files unless the worker changed them.
- Worktrees are removed with `git worktree remove` once their handoff is accepted or abandoned,
  and only after every changed file has been confirmed in the main tree with its sealed sha256.
  Their handoff directories are kept.
