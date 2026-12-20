---
name: cn-add-host-capability
description: Add or change a NoteHost capability (file open/save, staging, asset read, picker, clipboard, actions) so the editor stays environment-agnostic and every host - web, desktop (Tauri), capy - implements it or hides the feature. Use when the editor needs something from its environment.
---

# Add a host capability

**Entry rule:** the editor only talks to `NoteHost` (`.docs/architecture.md` §3). It never imports Tauri, capy, File System Access or OPFS directly.

## Rules
- Define the capability once in the `NoteHost` contract with a JS doc type; bytes as `Uint8Array`/`Blob`, never base64 or JSON.
- Implement it in **every** host: WebHost (File System Access or fallback `<input type=file>` + download), DesktopHost (Tauri; atomic writes), CapyHost (`invoke`).
- If a host cannot support it (for example the clipboard outside a secure context), expose `supports.<capability> = false` and the editor hides the button; it never shows a button that fails.
- Host-specific extras go in `actions`, not in the contract.
- Desktop writes are atomic (`.tmp` + `rename`); a failed save never truncates the file.
- No network.

## Steps
1. `cn-load-context` (NoteHost row).
2. Test with a fake `NoteHost` in the editor (the button appears/hides, bytes flow).
3. Implement in each host; add host-level tests where possible.
4. Update `.docs/architecture.md` §3.

## Verification
- `test-runner`; `security-auditor` for file writes, clipboard or CSP changes.
