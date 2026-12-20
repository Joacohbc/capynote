---
name: cn-big-plan
description: Plan and orchestrate a multi-step capynote initiative as a DAG of vertical slices - dependent slices as stacked PRs, independent ones in sibling git worktrees (each slice implemented by DeepSeek via cn-orchestrate). Use for multi-point work like the migration S0–S8 or N4+N5.
argument-hint: "plan|status|restack|cleanup [initiative slug or description]"
---

# Big plan (DAG + stacked PRs + parallel worktrees)

## plan
1. `cn-load-context` across all areas; check blocking decisions in `.docs/roadmap.md`.
2. Slice vertically: each slice compiles, is tested and is reviewable alone. Reuse roadmap point ids when the initiative is already there.
3. Dependencies: dependent edge → stacked PR (max 3–4 deep before merging the base); independent → sibling worktree `../wt-<slug>-<step>` (the devcontainer mounts the parent folder, so tests run per worktree).
4. Reserve shared resources: pre-assign `Dn` numbers per slice; never edit `.docs/roadmap.md` from parallel worktrees (prune it in the last slice or `cleanup`).
5. Write the ephemeral tracker `.docs/wayfinder/<slug>.md` (gitignored) with a table `Step | Title | Depends On | Mode | Branch | Base | Worktree | Status | PR` and reserved `Dn`.
6. Show the DAG (Mermaid `flowchart LR`) and the tracker; wait for approval.

## execute
- Each slice runs through `/cn-orchestrate <step>` (Opus prepares and audits, DeepSeek implements).
- Stacked: `git switch -c feat/<slug>-s2 feat/<slug>-s1`, then `gh pr create --base feat/<slug>-s1` after asking.
- Parallel: `git fetch origin && git worktree add ../wt-<slug>-s3 -b feat/<slug>-s3 origin/main`.
- Update `Status` and `PR` in the tracker as each slice finishes.

## restack
```bash
git fetch origin
git rebase --onto origin/main feat/<slug>-s1 feat/<slug>-s2
git push --force-with-lease origin feat/<slug>-s2
gh pr edit feat/<slug>-s2 --base main
```
Ask before force-pushing. Repeat upward in topological order.

## cleanup
1. `git worktree remove ../wt-<slug>-<step>` and `git worktree prune`.
2. `doc-editor` final pass; prune finished points from `.docs/roadmap.md`.
3. Delete `.docs/wayfinder/<slug>.md`.
