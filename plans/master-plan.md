# Master plan: host the pfc_exp3b URDF viewer

Source: `plans/plan-for-host.md` (the user's handoff plan, 2026-12-11). Goal: host `index.html`
+ `model/` as a static GitHub Pages site (deploy from `main` / root) with collision meshes
working. Hosting is switched on only after the user's approval (ruling 5).

- Phase 1 (`plans/01-phase1-host-ready.md`): make the repo host-ready: sensor-marker rewrite,
  test harness + model integrity checks, README / .gitignore / .nojekyll, browser verification,
  then commit and push as vyshnav (one-line commits).
- Phase 2 (after approval): enable Pages, verify the live URL. Optional later: Draco/meshopt
  collision compression, triangle-budget tuning for `base`.
