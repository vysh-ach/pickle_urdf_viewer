# Execution order

1. `plans/01-phase1-host-ready.md`: packages p1-sensors, p1-harness, p1-docs run in parallel
   (disjoint paths); then validator on p1-sensors (uses the p1-harness tests); then phase close
   (commit + push as vyshnav, Slack the user for hosting approval).
2. Phase 2 (Pages) only after ruling 5's approval is recorded.
