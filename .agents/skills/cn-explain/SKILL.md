---
name: cn-explain
description: Read-only high-level explanation of a carpinote flow, module or diff (open/save, history, NoteHost, chips and associated files, WASM boundary), grounded in real code and supported by syntax-safe Mermaid diagrams.
argument-hint: "[flow, module, or branch/PR]"
---

# Explain with diagrams

Read-only. Never edit files or switch branches.

## Steps
1. `cn-load-context` for the topic, then read the real code. Never guess; while this repo has no code, say so and explain the design from `.docs/` (and capy's reference code when relevant).
2. Synthesize: why it exists, who acts (author, host, agent), what bytes/state move between editor, WASM core and host, and which rules govern it.
3. 1–2 Mermaid diagrams: `flowchart LR` (pipeline), `sequenceDiagram` (editor ↔ core ↔ host), `stateDiagram-v2` (read-only vs editable note, history). Quote labels with special characters, no HTML in labels, ≤ 12 nodes.

## Output
1. Summary (3–5 bullets).
2. Diagram(s).
3. Key invariants and entry points (file and symbol references).
