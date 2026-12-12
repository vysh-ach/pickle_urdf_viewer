# Human rulings (append-only, dated)

The user's decisions for this repo. They override plans. The orchestrator appends a ruling
the moment the user gives it, quoting the user's words where they are short. A ruling is never
edited; a later ruling supersedes an earlier one by number.

1. **2026-12-11: mirror the digitaltwin orchestration.** "adapt it for this repo": the
   `dt_kitless_profile` setup (protocol, coder/validator/runner agents, sealed handoffs, ledger,
   no agent commits, per-phase commit proposals) is ported here as `urdf_viewer_profile`.
2. **2026-12-11: no agent commits.** Carried over from digitaltwin ruling 23. Agents propose;
   the user verifies and commits.

3. **2026-12-11: push as vyshnav, not with Claude.** "Add a rule to push as vyshnav (not with
   claude)." Supersedes ruling 2 for the orchestrator only: at phase close the orchestrator commits
   and pushes using the repo's configured git identity (`vysh-ach`), never `--author`, and with
   **no** `Co-Authored-By: Claude` or `Claude-Session` trailers. Workers still never commit.
4. **2026-12-11: one-line commits.** "All commits should be 1 liners." Every commit message is a
   single line: no body, no trailers.
5. **2026-12-11: hosting needs approval.** "ping vyshnav on slack and ask his approval to host the
   app." Execute `plans/plan-for-host.md`; GitHub Pages is enabled only after the user approves on
   Slack.
6. **2026-12-11: stack.** Static three.js page (`index.html`, three 0.160 + urdf-loader 0.12.3 from
   jsDelivr, no build step), plus the Python converter `tools/convert_urdf.py`; model in `model/`.

## Open questions (agents must not assume an answer)

- Whether Firefox must be tested by automation (Playwright's Firefox is a separate download) or by hand.
- Whether collision GLBs get Draco/meshopt compression (plan: optional).


7. **2026-12-12: t105 is the default model.** "pfc_t105_cad_arm.urdf - make this as default, remove
   pex3b". The hosted model becomes pfc_t105_cad_arm (source
   `/home/vyshnav/Documents/EP2_pfc/pfc_t105_cad_arm/pfc_t105_cad_arm/`); pfc_exp3b is removed from the
   repo. Converted at full detail (no decimation; the user asked to host the full mesh, 2026-12-11).
