import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SHORTCUTS,
  ariaKeyShortcuts,
  findGlobalShortcut,
  formatCombo,
  getShortcut,
  isMacPlatform,
  matchesShortcut,
  shortcutLabel,
  withShortcut,
} from "./shortcuts";
import { MENU_ACTIONS } from "./events";

const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("matching", () => {
  it("accepts Cmd or Ctrl for the mod key, in either letter case", () => {
    expect(matchesShortcut(key({ key: "F", ctrlKey: true, shiftKey: true }), "search")).toBe(true);
    expect(matchesShortcut(key({ key: "f", metaKey: true, shiftKey: true }), "search")).toBe(true);
  });

  it("rejects missing, extra or wrong modifiers and IME composition", () => {
    for (const init of [
      { key: "f", ctrlKey: true },
      { key: "F", shiftKey: true },
      { key: "F", ctrlKey: true, shiftKey: true, altKey: true },
      { key: "F", ctrlKey: true, shiftKey: true, isComposing: true },
      { key: "g", ctrlKey: true, shiftKey: true },
    ]) {
      expect(matchesShortcut(key(init), "search")).toBe(false);
    }
  });

  it("tells Mod+Enter (generate) from Mod+Shift+Enter (Focus)", () => {
    const generate = key({ key: "Enter", ctrlKey: true });
    const focus = key({ key: "Enter", metaKey: true, shiftKey: true });
    expect(matchesShortcut(generate, "generate")).toBe(true);
    expect(matchesShortcut(generate, "toggleFocus")).toBe(false);
    expect(matchesShortcut(focus, "toggleFocus")).toBe(true);
    expect(matchesShortcut(focus, "generate")).toBe(false);
  });

  it("matches Shift+digit by physical key, which the layout turns into a symbol", () => {
    expect(
      matchesShortcut(
        key({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true }),
        "toggleNavigator",
      ),
    ).toBe(true);
    expect(
      matchesShortcut(
        key({ key: "@", code: "Digit2", metaKey: true, shiftKey: true }),
        "toggleInspector",
      ),
    ).toBe(true);
    expect(
      matchesShortcut(
        key({ key: "1", code: "Digit1", ctrlKey: true, altKey: true }),
        "toggleNavigator",
      ),
    ).toBe(false);
  });

  it("opens the help with Cmd/Ctrl+/ even where / needs Shift (Italian layout)", () => {
    expect(matchesShortcut(key({ key: "/", ctrlKey: true }), "shortcuts")).toBe(true);
    expect(matchesShortcut(key({ key: "/", metaKey: true, shiftKey: true }), "shortcuts")).toBe(
      true,
    );
    expect(matchesShortcut(key({ key: "/" }), "shortcuts")).toBe(false);
  });

  it("Escape is a bare key", () => {
    expect(matchesShortcut(key({ key: "Escape" }), "exitFocus")).toBe(true);
    expect(matchesShortcut(key({ key: "Escape", ctrlKey: true }), "exitFocus")).toBe(false);
  });

  it("findGlobalShortcut returns only shortcuts the app handles, with their menu action", () => {
    const found = findGlobalShortcut(key({ key: "Enter", ctrlKey: true, shiftKey: true }));
    expect(found?.action).toBe(MENU_ACTIONS.toggleFocus);
    expect(findGlobalShortcut(key({ key: "Enter", ctrlKey: true }))).toBeNull(); // generate: not global
    expect(findGlobalShortcut(key({ key: "b", ctrlKey: true }))).toBeNull(); // Milkdown
  });

  it("no two shortcuts share a combination, and every global one mirrors a distinct menu action", () => {
    const probes = SHORTCUTS.flatMap((s) => ("combo" in s ? [s] : []));
    for (const s of probes) {
      const c = s.combo as import("./shortcuts").Combo;
      const e = key({
        key: c.key ?? "",
        code: c.code ?? "",
        ctrlKey: Boolean(c.mod),
        altKey: Boolean(c.alt),
        shiftKey: c.shift === true,
      });
      const hits = probes.filter((o) => matchesShortcut(e, o.id));
      expect(hits.map((h) => h.id)).toEqual([s.id]);
    }
    const actions = SHORTCUTS.flatMap((s) => ("action" in s ? [s.action] : []));
    expect(new Set(actions).size).toBe(actions.length);
  });
});

describe("display", () => {
  it("shows symbols on macOS and words elsewhere", () => {
    expect(shortcutLabel("search", true)).toBe("⇧⌘F");
    expect(shortcutLabel("search", false)).toBe("Ctrl+Maiusc+F");
    expect(shortcutLabel("toggleFocus", true)).toBe("⇧⌘↩");
    expect(shortcutLabel("toggleFocus", false)).toBe("Ctrl+Maiusc+Invio");
    expect(shortcutLabel("heading1", true)).toBe("⌥⌘1");
    expect(shortcutLabel("heading1", false)).toBe("Ctrl+Alt+1");
    expect(shortcutLabel("exitFocus", false)).toBe("Esc");
    expect(shortcutLabel("navigatorRename", true)).toBe("F2");
    expect(formatCombo({ mod: true, label: "B" }, false)).toBe("Ctrl+B");
  });

  it("builds aria-keyshortcuts and tooltips from the same entry", () => {
    expect(ariaKeyShortcuts("search", true)).toBe("Meta+Shift+F");
    expect(ariaKeyShortcuts("search", false)).toBe("Control+Shift+F");
    expect(ariaKeyShortcuts("navigatorRename")).toBeUndefined();
    vi.stubGlobal("navigator", { platform: "Win32" });
    expect(withShortcut("Cerca nel manoscritto", "search")).toBe(
      "Cerca nel manoscritto (Ctrl+Maiusc+F)",
    );
    expect(withShortcut("Vai", "navigatorMove")).toBe("Vai (↑ ↓ ← →)");
  });

  it("detects the platform from userAgentData first, then navigator.platform", () => {
    vi.stubGlobal("navigator", { platform: "Win32", userAgentData: { platform: "macOS" } });
    expect(isMacPlatform()).toBe(true);
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    expect(isMacPlatform()).toBe(true);
    vi.stubGlobal("navigator", { platform: "Linux x86_64" });
    expect(isMacPlatform()).toBe(false);
  });

  it("every entry has an Italian description and something to show", () => {
    for (const s of SHORTCUTS) {
      expect(getShortcut(s.id).description.length).toBeGreaterThan(3);
      expect(shortcutLabel(s.id, false).length).toBeGreaterThan(0);
    }
  });
});
