#!/usr/bin/env python3
"""PreToolUse[Bash] guard for pickle_urdf_viewer (adapted from the digitaltwin effort).

Enforces the git rulings (.agents/rules/human-rulings.md 2-4):

1. Never: `git stash` (except list/show), `reset --hard`, `commit --amend`, `rebase`,
   `checkout -- <path>`, force-push.
2. Workers never commit: `git add/commit/push` is blocked when it runs in a worker
   worktree (/home/vyshnav/wt-uv/...).
3. Commits are one line, as vyshnav: no `--author`, at most one `-m`, no newline in the
   message, no `-F`/editor messages, no Claude trailers.

Quoted text that merely mentions git (echo, heredocs) is not a command. Fails open on
unexpected input: a broken hook must never block all Bash.
"""

import json
import re
import shlex
import sys

WORKTREES = "/home/vyshnav/wt-uv"
OPERATORS = {";", "&&", "||", "|", "&", "\n", "(", ")", "{", "}"}
ENV_ASSIGN = re.compile(r"^[A-Za-z_]\w*=")
CLAUDE_TRAILER = re.compile(r"co-authored-by:.*claude|claude-session|generated with \[?claude", re.I)


def git_commands(tokens):
    """Yield (git_option_tokens, subcommand, args) for each `git ...` command in tokens."""
    i, new_cmd = 0, True
    while i < len(tokens):
        tok = tokens[i]
        if tok in OPERATORS:
            new_cmd = True
            i += 1
            continue
        if new_cmd:
            new_cmd = False
            while i < len(tokens) and ENV_ASSIGN.match(tokens[i]):
                i += 1
            if i < len(tokens) and tokens[i] == "git":
                j, opts = i + 1, []
                while j < len(tokens) and tokens[j].startswith("-"):
                    step = 2 if tokens[j] in ("-c", "-C") else 1
                    opts += tokens[j:j + step]
                    j += step
                k = j + 1
                while k < len(tokens) and tokens[k] not in OPERATORS:
                    k += 1
                if j < len(tokens):
                    yield opts, tokens[j], tokens[j + 1:k]
                i = k
                continue
        i += 1


def problem(cmd, cwd):
    try:
        lex = shlex.shlex(cmd, posix=True, punctuation_chars=True)
        lex.whitespace_split = True
        tokens = list(lex)
    except ValueError:
        return None
    for opts, sub, args in git_commands(tokens):
        where = opts[opts.index("-C") + 1] if "-C" in opts else cwd
        if sub == "stash" and (args[:1] or [""])[0] not in ("list", "show"):
            return "`git stash` is banned (PROTOCOL §9)."
        if sub == "reset" and "--hard" in args:
            return "`git reset --hard` is banned (PROTOCOL §9)."
        if sub == "rebase":
            return "`git rebase` is banned (PROTOCOL §9)."
        if sub == "checkout" and "--" in args:
            return "`git checkout -- <path>` is banned (PROTOCOL §9)."
        if sub == "push" and any(a in ("-f", "--force", "--force-with-lease") or a.startswith("+")
                                 or a.startswith("--force") for a in args):
            return "force-push is banned (ruling 3)."
        if sub in ("add", "commit", "push") and (where or "").startswith(WORKTREES):
            return f"workers never `git {sub}` (no-agent-commits.md); only the orchestrator commits, in the main tree."
        if sub == "commit":
            if "--amend" in args:
                return "`git commit --amend` is banned (PROTOCOL §9)."
            if any(a == "--author" or a.startswith("--author=") for a in args):
                return "never pass --author: commit as the repo's identity, vyshnav (ruling 3)."
            if any(a in ("-F", "--file") or a.startswith("--file=") for a in args):
                return "commit messages are one line via a single -m (ruling 4)."
            msgs = [args[n + 1] for n, a in enumerate(args) if a in ("-m", "--message") and n + 1 < len(args)]
            msgs += [a.split("=", 1)[1] for a in args if a.startswith("--message=")]
            msgs += [a[2:] for a in args if a.startswith("-m") and len(a) > 2]
            if not msgs:
                return "commit needs a single one-line -m message (ruling 4)."
            if len(msgs) > 1 or any("\n" in m for m in msgs):
                return "commit messages are exactly one line: one -m, no body, no trailers (ruling 4)."
            if any(CLAUDE_TRAILER.search(m) for m in msgs):
                return "no Claude co-author/session lines in commits: push as vyshnav (ruling 3)."
    return None


def main() -> int:
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    cmd = (data.get("tool_input") or {}).get("command") or ""
    if "git" not in cmd:
        return 0
    why = problem(cmd, data.get("cwd") or "")
    if why:
        print(f"BLOCKED: {why}", file=sys.stderr)
        return 2
    return 0


sys.exit(main())
