"use client";

import { useCallback, useEffect, useRef } from "react";

export const LEAVE_MESSAGE = "This form has unsaved changes. Leave without saving them?";

/**
 * Warn before unsaved changes are thrown away.
 *
 * Three ways out are covered: closing or reloading the tab (beforeunload), a
 * link anywhere in the app — the sidebar, the bottom bar — caught before
 * Next's router sees the click (it offers no "about to leave" event of its
 * own), and a switch made by the screen itself, which goes through `leave`.
 * The browser's Back button is the one the App Router gives no way to stop.
 */
export function useUnsavedGuard() {
  const dirty = useRef(false);

  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);

  /** Run `go` now, or only once the user agrees to lose their changes. */
  const leave = useCallback((go: () => void) => {
    if (dirty.current && !window.confirm(LEAVE_MESSAGE)) return;
    dirty.current = false;
    go();
  }, []);

  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!dirty.current) return;
      e.preventDefault();
      e.returnValue = "";
    }
    function onClick(e: MouseEvent) {
      if (!dirty.current || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const anchor = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      // New tabs, downloads and the PDF/file routes leave this page where it is.
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return;
      if (window.confirm(LEAVE_MESSAGE)) return;
      e.preventDefault();
      e.stopPropagation();
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return { setDirty, leave };
}
