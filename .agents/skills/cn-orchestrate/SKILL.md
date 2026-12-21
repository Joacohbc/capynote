---
name: cn-orchestrate
description: Run one capynote roadmap point (T2, K1, P0, N1–N12) with Claude Opus 5.5 as orchestrator and DeepSeek V4.1 Flash (opencode) as the implementing subagent - prepare the SPEC and prompt, launch DeepSeek, audit the diff and tests independently, send findings back, and deliver a commit and stacked PR. Use for every roadmap point.
argument-hint: "<point id, e.g. S1> [plan|launch|audit|deliver]"
---

# Orchestrate a roadmap point

Opus never implements the point itself: it prepares, launches, audits, corrects through DeepSeek and delivers (`.docs/architecture.md` D11). Phases map onto `/cn-task`.

## 1. Prepare (= `/cn-task plan`)
1. Find the point in `.docs/roadmap.md`. Stop and ask if an open decision blocks it or a dependency is not merged.
2. Run `cn-load-context` for its areas and read the code it will change (capy is the reference while this repo has no code).
3. Write the **SPEC** (Task Card) and show it to the user; wait for approval.
4. Write the **DeepSeek prompt** to the scratchpad (never commit it) with:
   - goal and verifiable acceptance criteria;
   - files it may and may not touch;
   - the rules that apply (cite `.docs/format.md` §4, `AGENTS.md` MUST lines);
   - tests to write first and the exact devcontainer commands to run them;
   - "do not commit"; what to report (files changed, test output, open questions).

## 2. Launch (= `/cn-task approve`)
- Only after the user approves the SPEC. `--auto` lets DeepSeek edit and run commands unattended, so state the target branch when asking.
- Create a branch for the point in the main checkout first, then run without `--worktree`: `opencode run -m opencode-go/deepseek-v4.1-flash --auto --title <point> "$(cat <prompt>)"` (the devcontainer mounts only the main checkout; this applies to capynote and capy).
- Points run on branches of the main checkout. Parallel points are allowed only when they touch disjoint files, otherwise run them sequentially; run in the background and wait for the completion notification, never poll.

## 3. Audit (= `/cn-task review`)
1. Read the **full diff**, not DeepSeek's summary.
2. Run the tests yourself in the devcontainer (`test-runner`).
3. Launch `code-reviewer` in a clean context with only the SPEC, `AGENTS.md`, the governing `.docs/` and the diff. Add `format-auditor` (format/history), `security-auditor` (C1, S5, S6, N2, N4, N5 or any untrusted input), `perf-gate` (editor, WASM, heavy chunks).
4. Check every acceptance criterion and the five compatibility rules.

## 4. Correct
- Send findings to the same session: `opencode run -s <session-id> -m opencode-go/deepseek-v4.1-flash --auto "<findings>"` with path, line, problem and expected result. Get the id from `opencode session list`.
- Re-audit. After **3 rounds** still failing, stop and ask the user instead of insisting.
- If a finding is a deliberate exception the user accepts, write it into the SPEC before re-reviewing.

## 5. Deliver (= `/cn-task finish`)
1. `doc-editor`: update the governing `.docs/`, `context.md`, new `Dn` rows; delete the point from `.docs/roadmap.md`.
2. Atomic Conventional Commit in English explaining the *why*, with the session's attribution lines.
3. Ask before pushing; then open a PR stacked on the point it depends on. Never merge.
4. Report: point, branch, commit, tests, review findings fixed, rounds used, retrospective (systemic fixes only).
