// Question before losing unsaved changes. Asking again while it is open gives the same answer.
import type { Translate } from "carpinote-editor";

export function createDiscardDialog({ parent, tr }: { parent: HTMLElement; tr: Translate }) {
  let answer: Promise<boolean> | null = null;
  let resolveAnswer: ((value: boolean) => void) | null = null;
  let overlayShown: HTMLDivElement | null = null;

  function close(result: boolean): void {
    if (overlayShown) {
      overlayShown.remove();
      overlayShown = null;
    }
    const resolve = resolveAnswer;
    resolveAnswer = null;
    answer = null;
    resolve?.(result);
  }

  function ask(): Promise<boolean> {
    if (answer) return answer;
    const overlay = document.createElement("div");
    overlay.className = "desktop-confirm-backdrop";
    const dialog = document.createElement("div");
    dialog.className = "desktop-confirm";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-modal", "true");
    const message = document.createElement("p");
    message.textContent = tr("¿Cerrar la nota actual sin guardar los cambios?");
    const actions = document.createElement("div");
    actions.className = "desktop-confirm-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = tr("Cancelar");
    const discard = document.createElement("button");
    discard.type = "button";
    discard.className = "danger";
    discard.textContent = tr("Descartar");
    actions.append(cancel, discard);
    dialog.append(message, actions);
    overlay.append(dialog);
    overlayShown = overlay;
    answer = new Promise<boolean>((resolve) => {
      resolveAnswer = resolve;
      const finish = (value: boolean) => close(value);
      cancel.addEventListener("click", () => finish(false));
      discard.addEventListener("click", () => finish(true));
      overlay.addEventListener("click", (event) => {
        if (event.target === overlay) finish(false);
      });
      parent.append(overlay);
      cancel.focus?.();
    });
    return answer;
  }

  return { ask, close };
}
