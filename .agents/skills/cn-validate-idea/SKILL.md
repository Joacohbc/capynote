---
name: cn-validate-idea
description: Critically validate a raw product or technical idea for carpinote against .docs/ (product, format compatibility rules, architecture D1–Dn, security, roadmap) to surface contradictions, hidden costs and simpler alternatives before implementation. Read-only.
argument-hint: "[raw idea]"
---

# Validate an idea

Read-only. Be constructively critical: name real tensions, costs and simpler options.

## Steps
1. Read `.docs/product.md`, `.docs/format.md` (§4 rules), `.docs/architecture.md` (§4 and D1–Dn), `.docs/security.md` and `.docs/roadmap.md`.
2. Evaluate:
   - **Product fit:** does it serve the single author across web, desktop and capy?
   - **Format cost:** does it need a new version, a new chip kind or new associated files? Will older readers keep the data (rules 1–5)?
   - **Architecture cost:** does it break core purity, the `NoteHost` boundary, the JS keystroke path, offline or a `Dn`?
   - **Performance:** keystroke latency, load time, bundle and `carpinote.html` size.
   - **Roadmap tension:** conflicts or dependencies with planned points or open decisions.
   - **MVP:** the smallest slice that delivers the value.

## Output
- **Verdict:** `Proceed` | `Pivot / Adjust` | `Defer` | `Discard`
- Strengths (with doc references)
- Tensions and risks (citing rules and `Dn`)
- Suggested MVP
- **Next step (ask, do not write):** add it to `.docs/roadmap.md`, start `/cn-task plan`, or `/cn-big-plan`.
