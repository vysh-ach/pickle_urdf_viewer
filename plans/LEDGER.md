# Ledger (append-only)

| date | task/attempt | digest | verified by orchestrator | does NOT establish | commit |
|---|---|---|---|---|---|
| 2026-12-11 | plan-pack/attempt-01 | e61892d902f1778cf4997873e17a201c28671d0346055b68ca849ab87527897f | ht verify VERIFIED | n/a | (phase-1 commits) |
| 2026-12-11 | p1-docs/attempt-01 | 9301a4086a587bd26bab5d4ead2f6b5c77ccfed0b3c78c9c102a13da383c68fb | verify --run-tests VERIFIED; diff read | README commands for tests/ were checked after integration only | (phase-1 commits) |
| 2026-12-11 | p1-sensors/attempt-01 | 05ae0e316f7245a4109d0d13917b3a6b994600aef00995cce94f6fbc4f920604 | verify --run-tests VERIFIED; diff confined to sensors section | not exercised in a real browser (headless-Chrome run blocked pending user approval) | (phase-1 commits) |
| 2026-12-11 | p1-harness/attempt-01 (status blocked: page_gputest not_run) | 72942004dcd66f177af4efeeb2f09dbb250150c450495e7cd849be2df77dbc71 | verify VERIFIED, not_run tests skipped; suite 86 | the coder's self-check ran page_gputest once before ht skipped not_run tests (exit 1, on pre-fix index.html, output not kept) | (phase-1 commits) |
| 2026-12-11 | p1-sensors-validate/attempt-01 | f26c5fb6e666b71f8021752de6359b9400c67084518dc1f16771c6912a16c55e | verify --run-tests VERIFIED; integrated suite 87 passed, ruff clean | browser smoke not run | (phase-1 commits) |
| 2026-12-11 | phase-1 close | — | pushed to origin/main as vysh-ach | Pages not enabled (awaiting approval) | 4dd2856 5c45454 18e639c |
| 2026-12-11 | plan-pack/attempt-02 | 9401d3e88884af0ceaa9cd8f8b99394541f19d1a18e39cc821f53f88161007ae | ht verify VERIFIED (supersedes attempt-01) | n/a | (phase-2 commits) |
| 2026-12-11 | p2-objstream/attempt-01 | 0552ed0fb954c13c5d229ed01833b5962348861eb369674894778b3ca489d733 | verify --run-tests VERIFIED; diff read; own bench 496 ms / 265 MB peak on 184 MB base.obj | worker has no timeout (validator obs. 1) | (phase-2 commits) |
| 2026-12-11 | p2-objstream-validate/attempt-01 | 94e06f5f4197de4135cd1f0ae7469b7ea074429a93f3d325955d9e0b9b83f3ae | verify --run-tests VERIFIED; integrated suite 96 passed, ruff clean | worker tested in node worker_threads, browser tier below | (phase-2 commits) |
| 2026-12-11 | browser tier (orchestrator) | — | page_gputest PASS (bundled model 12.2 s, collision 23, CAD pose, sensors 23/0/23); drop_gputest PASS (raw pfc_t105_cad_arm: 1361/1361 meshes, 4,743,019 tris, 7.0 s, heap 426 MB) | Chrome only; Firefox not tested; hosted OBJ URLs only tested headless | (phase-2 commits) |
