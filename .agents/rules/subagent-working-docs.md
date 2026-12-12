# Subagent working documents

- Every assigned worker creates `~/changelog/pickle_urdf_viewer/worklogs/<agent-name>/<task-id>.md`
  before implementation. The orchestrator provides unique, path-safe names. Read an existing
  document before resuming.
- Sections, in order:
  1. Goal and acceptance criteria;
  2. Implementation details;
  3. Roadblocks and warnings;
  4. Test case results;
  5. TLDR;
  6. Next steps and handoff.
- Under Goal, record the plan reference and its SHA-256, inputs, owned paths, dependencies and scope.
- For each test, record the scenario, exact command, outcome (pass / fail / not_run / blocked),
  exit code and an evidence reference. Never fabricate results.
- Record each roadblock with its impact, evidence, attempted resolution and remaining dependency.
  If there are no known roadblocks, say so explicitly.
- Keep TLDR short: what works, what changed, what remains incomplete.
- Update after each meaningful step, test batch, blocker or correction, and before returning
  control. Do not log private chain-of-thought or secrets.
- Coders also append one entry per attempt to `~/changelog/pickle_urdf_viewer/CHANGELOG.md`,
  using this format: `## <date> <task_id>/<attempt_id> (<agent>)` followed by 2-5 bullets of
  user-visible change. Mark the entry `(pending verification)`; the orchestrator replaces that
  marker with the handoff digest after acceptance.
- Before a handoff, freeze the document as `working-doc.md` in the attempt directory
  (`tools/handoff/ht snapshot`) and list it in the handoff artifacts with its SHA-256.
- Return to the orchestrator: the live worklog path, the snapshot path, the handoff path and
  `payload_sha256`.
- Workers do not stage or commit.
