import { Check, TriangleAlert } from "lucide-react";
import { useSyncExternalStore } from "react";

import { ICON } from "./icons";

const SHOWN_FOR = 5000;
/** Long enough to notice a slip, and to reach the button. */
const UNDO_SHOWN_FOR = 10_000;

type Undo = () => Promise<unknown>;
type Toast = { text: string; undo?: Undo; failed?: boolean };

let current: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Toast | null) {
  current = next;
  for (const listener of listeners) listener();
}

function show(toast: Toast) {
  clearTimeout(timer);
  set(toast);
  timer = setTimeout(() => set(null), toast.undo ? UNDO_SHOWN_FOR : SHOWN_FOR);
}

/**
 * Confirms something that worked, such as a saved budget. A newer message replaces it.
 * With `undo`, the message has a button that calls it. `undo` says itself that it worked.
 */
export function say(text: string, undo?: Undo) {
  show({ text, undo });
}

async function takeBack({ text, undo }: Toast) {
  // Without its button, so that a second click can't undo it twice.
  show({ text });
  try {
    await undo?.();
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    show({ text: `That wasn't undone. ${reason}`.trim(), undo, failed: true });
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function Toasts() {
  const toast = useSyncExternalStore(subscribe, () => current);
  // The region is always on the page, because screen readers only announce changes inside one.
  return (
    <div className="toasts" aria-live="polite">
      {toast && (
        <div key={toast.text} className="toast">
          {toast.failed ? <TriangleAlert {...ICON} /> : <Check {...ICON} />}
          <p>{toast.text}</p>
          {toast.undo && (
            <button className="link-button" onClick={() => takeBack(toast)}>
              Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
