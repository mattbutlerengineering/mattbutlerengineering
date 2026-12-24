import { useState, useEffect, useCallback, useMemo, useRef } from "react";

type Breakpoint = "mobile" | "tablet" | "desktop";

interface PanelState {
  historyVisible: boolean;
  inspectorVisible: boolean;
}

interface PanelLayout extends PanelState {
  breakpoint: Breakpoint;
  toggleHistory: () => void;
  toggleInspector: () => void;
  closeOverlays: () => void;
}

const STORAGE_KEY = "gen-panel-prefs";
const MOBILE_QUERY = "(max-width: 767px)";
const TABLET_QUERY = "(min-width: 768px) and (max-width: 1024px)";

function getBreakpoint(): Breakpoint {
  if (typeof window === "undefined") return "desktop";
  if (window.matchMedia(MOBILE_QUERY).matches) return "mobile";
  if (window.matchMedia(TABLET_QUERY).matches) return "tablet";
  return "desktop";
}

function getDefaults(bp: Breakpoint): PanelState {
  switch (bp) {
    case "mobile":
      return { historyVisible: false, inspectorVisible: false };
    case "tablet":
      return { historyVisible: false, inspectorVisible: false };
    case "desktop":
      return { historyVisible: true, inspectorVisible: true };
  }
}

function readStoredPrefsMap(): Record<string, PanelState> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, PanelState>;
    }
    return {};
  } catch {
    return {};
  }
}

function loadPrefs(bp: Breakpoint): PanelState {
  const saved = readStoredPrefsMap();
  const prefs = saved[bp];
  if (
    prefs &&
    typeof prefs.historyVisible === "boolean" &&
    typeof prefs.inspectorVisible === "boolean"
  ) {
    return prefs;
  }
  return getDefaults(bp);
}

function savePrefs(bp: Breakpoint, state: PanelState): boolean {
  const existing = readStoredPrefsMap();
  const updated = { ...existing, [bp]: state };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    return true;
  } catch {
    return false;
  }
}

/**
 * Manages panel visibility state across breakpoints with localStorage persistence.
 * Returns current visibility, breakpoint, and toggle functions.
 */
export function usePanelLayout(): PanelLayout {
  const [breakpoint, setBreakpoint] = useState<Breakpoint>(getBreakpoint);
  const [panels, setPanels] = useState<PanelState>(() => loadPrefs(getBreakpoint()));
  const breakpointRef = useRef<Breakpoint>(breakpoint);

  // Listen for breakpoint changes
  useEffect(() => {
    const mobileQuery = window.matchMedia(MOBILE_QUERY);
    const tabletQuery = window.matchMedia(TABLET_QUERY);

    function handleChange() {
      const newBp = getBreakpoint();
      if (breakpointRef.current === newBp) return;
      breakpointRef.current = newBp;
      setBreakpoint(newBp);
      setPanels(loadPrefs(newBp));
    }

    mobileQuery.addEventListener("change", handleChange);
    tabletQuery.addEventListener("change", handleChange);

    return () => {
      mobileQuery.removeEventListener("change", handleChange);
      tabletQuery.removeEventListener("change", handleChange);
    };
  }, []);

  // Persist on change
  useEffect(() => {
    savePrefs(breakpoint, panels);
  }, [breakpoint, panels]);

  const toggleHistory = useCallback(() => {
    setPanels((prev) => ({ ...prev, historyVisible: !prev.historyVisible }));
  }, []);

  const toggleInspector = useCallback(() => {
    setPanels((prev) => ({ ...prev, inspectorVisible: !prev.inspectorVisible }));
  }, []);

  const closeOverlays = useCallback(() => {
    setPanels((prev) => {
      if (breakpoint === "desktop") return prev;
      return { ...prev, historyVisible: false, inspectorVisible: false };
    });
  }, [breakpoint]);

  return useMemo(
    () => ({
      ...panels,
      breakpoint,
      toggleHistory,
      toggleInspector,
      closeOverlays,
    }),
    [panels, breakpoint, toggleHistory, toggleInspector, closeOverlays]
  );
}
