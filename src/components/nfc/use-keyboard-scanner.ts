"use client";

import { useEffect } from "react";

const MAX_KEY_GAP_MS = 50;
const MAX_AVG_KEY_MS = 40;
const MIN_UID_LENGTH = 6;

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Detects USB "keyboard wedge" NFC readers: a burst of fast keystrokes ending in
 * Enter/Tab. Scans while a text field is focused are left alone so that field
 * (e.g. the assign-keychain dialog) receives the UID as normal typing.
 */
export function useKeyboardScanner(onScan: (uid: string) => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    let buffer = "";
    let startedAt = 0;
    let lastAt = 0;

    const onKeyDown = (event: KeyboardEvent) => {
      const now = performance.now();

      if (event.key === "Enter" || event.key === "Tab") {
        const length = buffer.length;
        const avg = length > 1 ? (lastAt - startedAt) / (length - 1) : Infinity;
        const fresh = now - lastAt <= MAX_KEY_GAP_MS * 2;
        const uid = buffer;
        buffer = "";
        if (length >= MIN_UID_LENGTH && avg <= MAX_AVG_KEY_MS && fresh) {
          if (isEditable(event.target)) return;
          event.preventDefault();
          event.stopPropagation();
          onScan(uid);
        }
        return;
      }

      if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      if (now - lastAt > MAX_KEY_GAP_MS) {
        buffer = "";
        startedAt = now;
      }
      buffer += event.key;
      lastAt = now;
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onScan, enabled]);
}
