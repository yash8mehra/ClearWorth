import { Check } from "lucide-react";
import { useSyncExternalStore } from "react";

import { ICON } from "./icons";

const SHOWN_FOR = 5000;

let message: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: string | null) {
  message = next;
  for (const listener of listeners) listener();
}

/** Confirms something that worked, such as a saved budget. A newer message replaces it. */
export function say(text: string) {
  clearTimeout(timer);
  set(text);
  timer = setTimeout(() => set(null), SHOWN_FOR);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function Toasts() {
  const text = useSyncExternalStore(subscribe, () => message);
  // The region is always on the page, because screen readers only announce changes inside one.
  return (
    <div className="toasts" aria-live="polite">
      {text && (
        <p key={text} className="toast">
          <Check {...ICON} /> {text}
        </p>
      )}
    </div>
  );
}
