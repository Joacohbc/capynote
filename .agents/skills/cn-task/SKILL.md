---
name: cn-task
description: Work a capynote task end to end in four phases - plan (read-only context, acceptance criteria, tests first, format rules, Dn decisions), approve (branch, implement, green tests via test-runner), review (code-reviewer + format/security/perf subagents in clean context, fix blockers/majors, re-verify), and finish (doc-editor, roadmap pruning, systemic retrospective, atomic commits and PR). Roadmap points use cn-orchestrate, which wraps these phases.
argument-hint: "plan|approve|review|finish [task or roadmap point]"
---

# Task workflow

Run the phase named in `$ARGUMENTS`. Never skip a phase silently. For a roadmap point, `/cn-orchestrate` runs these phases with DeepSeek as implementer.

## plan (read-only — no branch, no edits)
1. Find the item in `.docs/roadmap.md`; stop and ask if an open decision under "Decisiones abiertas" blocks it.
2. Run `cn-load-context` for every area, then read the code that will change and its callers.
3. For a bug, find how to reproduce it (failing test first).
4. Design against the rules: the five compatibility rules (`.docs/format.md` §4), core purity, `NoteHost` boundary, keystroke path in JS, offline. Follow `cn-change-format`, `cn-add-host-capability` or `cn-add-chip-kind` when they apply. Note any new `Dn`.
5. Present the **Task Card**: `Task`, `Source`, `Areas`, `Acceptance`, `Steps`, `Tests`, `Docs`, `Decisions`, `Explicit Exceptions`, `Risks`, `Out of scope`. Wait for `/cn-task approve`. Never commit plan files (an ephemeral copy may go to `.docs/wayfinder/<slug>.md`).
   - Any accepted workaround MUST be written into the Task Card now: reviewers only see the card and `.docs/`.

## approve (branch + implement + verify)
1. `git status`; never stash, reset or delete branches without asking.
2. `git fetch origin && git switch -c <type>/<slug> origin/main` (or the base of the stacked point).
3. Implement the card, tests first.
4. `test-runner` until green.

## review (isolated audit + remediate)
1. Launch `code-reviewer` plus, when they apply, `format-auditor`, `security-auditor` and `perf-gate`, each in a clean context with **only** the Task Card, `AGENTS.md`, the governing `.docs/` and `git diff main...HEAD`. Never pass conversation history.
2. Fix every `blocker` and `major`. A deliberate exception the user keeps goes into the card or `.docs/` before re-review.
3. Re-run `test-runner`.

## finish (docs + retrospective + commit & PR)
1. `doc-editor` updates `.docs/`, `context.md` and `Dn`; delete the finished item from `.docs/roadmap.md` in the same commit.
2. Retrospective: classify each mistake as one-off (nothing) or systemic. For systemic: 1) clarify the doc sentence; 2) add a test; 3) add a line in the owning doc; `AGENTS.md` last.
3. Atomic Conventional Commits in English with the *why*; summary (`Summary`, `Source`, `Tests`, `Review`, `Docs`, `Retrospective`); ask before pushing or opening a PR.
