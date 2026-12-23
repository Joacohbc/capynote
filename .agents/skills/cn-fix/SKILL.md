---
name: cn-fix
description: Apply a small, localized surgical change in carpinote (bugfix, copy tweak, config fix, small polish) with minimal blast radius and zero ceremony. Escalates to /cn-task plan if it touches the format, NoteHost, security or an open decision.
argument-hint: "[short description or bug report]"
---

# Surgical fix

## Escalation guardrail (check first)
Stop and escalate to `/cn-task plan` if the change:
- alters the zip layout, `doc.json`/chip schema, versions, limits or history (`.docs/format.md`);
- adds or changes a `NoteHost` capability or touches more than one host;
- touches untrusted-input parsing, CSP or file writes (`.docs/security.md`);
- depends on an open decision in `.docs/roadmap.md`;
- introduces new architectural behavior. A localized fix that touches several files (a signature and its callers) stays here.

## Steps
1. `cn-load-context` for the exact area; read only the target files and direct callers.
2. Reproduce with a failing test.
3. Smallest change that fixes the root cause. No drive-by refactors, renames or cleanup.
4. `test-runner` on the affected scope.
5. `doc-editor` only if documented behavior or `context.md` changed.
6. One atomic Conventional Commit (`fix(...)`) with the *why*. Ask before pushing.
