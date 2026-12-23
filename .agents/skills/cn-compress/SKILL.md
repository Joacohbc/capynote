---
name: cn-compress
description: Audit and compress carpinote's .docs/, AGENTS.md, .docs/context.md and .agents/skills/ to remove duplicates, accumulated notes and prose bloat while keeping every format rule, Dn decision, command and reference. Default mode is audit (read-only).
argument-hint: "[audit|apply] [optional path]"
---

# Compress documentation

Default `audit` (read-only). Edit only with `/cn-compress apply` or after the user confirms.

## Axes
1. Accumulated notes about the same rule or `Dn` → one rule or table row.
2. Cross-doc duplication → keep the owner per `cn-load-context` and link (`[format.md §4](format.md#4-reglas-de-compatibilidad)`). Likely duplicates: compatibility rules (owner `.docs/format.md` §4), limits (owner §3), `NoteHost` (owner `.docs/architecture.md` §3), roadmap item details vs `Dn` rows.
3. Multi-paragraph explanations → bullets or MUST/NEVER lines; `AGENTS.md` under ~150 lines.
4. `context.md` entries that repeat full specs → `Término | Código | Definición breve + link`.
5. Framework basics (Svelte, wasm-bindgen, Tauri) → remove.
6. Drift: finished items still in `.docs/roadmap.md`, orphaned `.docs/wayfinder/*.md`, "sin código" banners left after the code exists.

## Guardrails
- Never drop a compatibility rule, limit, `Dn` id, command, or file/symbol reference.
- Keep anchors used by `cn-load-context` and relative links working.
- `.docs/` in neutral Spanish; `AGENTS.md` and skills in English.

## Steps
1. Baseline: `wc -l -c AGENTS.md .docs/*.md .agents/skills/*/SKILL.md .agents/agents/*.md`.
2. Scan the six axes; verify contradictions against code (the code wins).
3. `audit`: report findings per owning file with estimated savings; ask.
4. `apply`: edit, check links, run `grep -rnE "\b(tenés|podés|hacé|fijate|borrá|agregá|acá)\b" .docs/ README.es.md`, re-measure.

## Output
`File | Before | After | Saved`, consolidations (`owner ← removed duplicates`), and the verification results.
