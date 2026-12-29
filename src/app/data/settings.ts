// The user's settings, kept in the webview's own storage and sent to Rust with `set_settings`.
// Lane: shell. Only notices on/off so far.

import { invoke, isTauri } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";

const KEY = "underground.notices";
const listeners = new Set<() => void>();

let notices = read();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/** Tells Rust the settings. Call once the event listeners are up: notices wait for this. */
export function sendSettings() {
  if (isTauri()) invoke("set_settings", { notices }).catch((e) => console.error("set_settings failed", e));
}

export function setNoticesOn(on: boolean) {
  notices = on;
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // Storage is off: the choice lasts until the window closes.
  }
  sendSettings();
  for (const l of listeners) l();
}

export function useNoticesOn(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => notices,
  );
}
