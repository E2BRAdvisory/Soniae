/**
 * Single registry of the keyboard shortcuts (FR-04.1): matching, display and the help
 * dialog read the same table, so tooltips, aria-keyshortcuts and «Scorciatoie da tastiera»
 * cannot drift apart. Entries with an `action` are handled by the app
 * (app/useGlobalShortcuts, they mirror the native menu accelerators); the others are
 * reference only (Milkdown formatting, Navigator keys) or handled where they are used.
 */
import { MENU_ACTIONS, type MenuAction } from "./events";

export type ShortcutGroup = "Generale" | "Vista" | "Scena" | "Formattazione" | "Navigator";

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  "Generale",
  "Vista",
  "Scena",
  "Formattazione",
  "Navigator",
];

/** A key combination. `mod` is Cmd on macOS and Ctrl elsewhere (both are accepted, as the menu does). */
export interface Combo {
  mod?: boolean;
  /** true: required; false (default): must be released; "any": ignored (the key itself needs it). */
  shift?: boolean | "any";
  alt?: boolean;
  /** KeyboardEvent.key, compared case-insensitively. */
  key?: string;
  /** KeyboardEvent.code, for keys whose `key` changes with Shift or the layout (digits). */
  code?: string;
  /** What the key cap shows. */
  label: string;
}

export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  /** Italian description shown in the help dialog. */
  description: string;
  combo?: Combo;
  /** Display text for entries that are not a single combination (Navigator keys). */
  text?: { mac: string; other: string };
  /** The native menu action it mirrors; makes it a global shortcut. */
  action?: MenuAction;
}

export const SHORTCUTS = [
  {
    id: "shortcuts",
    group: "Generale",
    description: "Mostra le scorciatoie da tastiera",
    combo: { mod: true, shift: "any", key: "/", label: "/" },
    action: MENU_ACTIONS.shortcuts,
  },
  {
    id: "search",
    group: "Generale",
    description: "Cerca nel manoscritto",
    combo: { mod: true, shift: true, key: "f", label: "F" },
    action: MENU_ACTIONS.search,
  },
  {
    id: "export",
    group: "Generale",
    description: "Esporta il manoscritto",
    combo: { mod: true, shift: true, key: "e", label: "E" },
  },
  {
    id: "toggleFocus",
    group: "Vista",
    description: "Attiva o disattiva la modalità Focus",
    combo: { mod: true, shift: true, key: "Enter", label: "Enter" },
    action: MENU_ACTIONS.toggleFocus,
  },
  {
    id: "exitFocus",
    group: "Vista",
    description: "Esci dalla modalità Focus",
    combo: { key: "Escape", label: "Esc" },
  },
  {
    id: "toggleNavigator",
    group: "Vista",
    description: "Mostra o nascondi il Navigator",
    combo: { mod: true, shift: true, code: "Digit1", label: "1" },
    action: MENU_ACTIONS.toggleNavigator,
  },
  {
    id: "toggleInspector",
    group: "Vista",
    description: "Mostra o nascondi l'Inspector",
    combo: { mod: true, shift: true, code: "Digit2", label: "2" },
    action: MENU_ACTIONS.toggleInspector,
  },
  {
    id: "generate",
    group: "Scena",
    description: "Genera la bozza con il Writer",
    combo: { mod: true, key: "Enter", label: "Enter" },
  },
  {
    id: "bold",
    group: "Formattazione",
    description: "Grassetto",
    combo: { mod: true, key: "b", label: "B" },
  },
  {
    id: "italic",
    group: "Formattazione",
    description: "Corsivo",
    combo: { mod: true, key: "i", label: "I" },
  },
  {
    id: "heading1",
    group: "Formattazione",
    description: "Titolo 1",
    combo: { mod: true, alt: true, code: "Digit1", label: "1" },
  },
  {
    id: "heading2",
    group: "Formattazione",
    description: "Titolo 2",
    combo: { mod: true, alt: true, code: "Digit2", label: "2" },
  },
  {
    id: "heading3",
    group: "Formattazione",
    description: "Titolo 3",
    combo: { mod: true, alt: true, code: "Digit3", label: "3" },
  },
  {
    id: "paragraph",
    group: "Formattazione",
    description: "Paragrafo normale",
    combo: { mod: true, alt: true, code: "Digit0", label: "0" },
  },
  {
    id: "quote",
    group: "Formattazione",
    description: "Citazione",
    combo: { mod: true, shift: true, key: "b", label: "B" },
  },
  {
    id: "undo",
    group: "Formattazione",
    description: "Annulla",
    combo: { mod: true, key: "z", label: "Z" },
  },
  {
    id: "redo",
    group: "Formattazione",
    description: "Ripeti",
    combo: { mod: true, shift: true, key: "z", label: "Z" },
  },
  {
    id: "navigatorMove",
    group: "Navigator",
    description: "Spostati tra le voci dell'albero",
    text: { mac: "↑ ↓ ← →", other: "↑ ↓ ← →" },
  },
  {
    id: "navigatorOpen",
    group: "Navigator",
    description: "Apri la scena o espandi il capitolo",
    text: { mac: "↩ oppure Spazio", other: "Invio oppure Spazio" },
  },
  {
    id: "navigatorRename",
    group: "Navigator",
    description: "Rinomina la voce",
    text: { mac: "F2", other: "F2" },
  },
  {
    id: "navigatorReorder",
    group: "Navigator",
    description: "Sposta la voce su o giù",
    text: { mac: "⌥↑ ⌥↓", other: "Alt+↑ Alt+↓" },
  },
  {
    id: "navigatorDelete",
    group: "Navigator",
    description: "Elimina la voce",
    text: { mac: "⌦", other: "Canc" },
  },
  {
    id: "navigatorMenu",
    group: "Navigator",
    description: "Apri il menu della voce",
    text: { mac: "Maiusc+F10", other: "Maiusc+F10" },
  },
] as const satisfies readonly Shortcut[];

export type ShortcutId = (typeof SHORTCUTS)[number]["id"];

const BY_ID = new Map<string, Shortcut>(SHORTCUTS.map((s) => [s.id, s]));

export function getShortcut(id: ShortcutId): Shortcut {
  return BY_ID.get(id) as Shortcut;
}

/** True on macOS (Cmd shortcuts, symbols); detected from the platform of the webview. */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || nav.platform || "";
  return /mac|iphone|ipad/i.test(platform);
}

/** True when the event is the combination, outside an IME composition. */
export function matchesCombo(e: KeyboardEvent, c: Combo): boolean {
  if (e.isComposing) return false;
  if ((e.metaKey || e.ctrlKey) !== Boolean(c.mod)) return false;
  if (e.altKey !== Boolean(c.alt)) return false;
  if (c.shift !== "any" && e.shiftKey !== Boolean(c.shift)) return false;
  if (c.code) return e.code === c.code;
  return c.key !== undefined && e.key.toLowerCase() === c.key.toLowerCase();
}

export function matchesShortcut(e: KeyboardEvent, id: ShortcutId): boolean {
  const combo = getShortcut(id).combo;
  return combo ? matchesCombo(e, combo) : false;
}

/** The shortcut of the event among those the app handles itself, if any. */
export function findGlobalShortcut(e: KeyboardEvent): Shortcut | null {
  for (const s of SHORTCUTS as readonly Shortcut[]) {
    if (s.action && s.combo && matchesCombo(e, s.combo)) return s;
  }
  return null;
}

function keyCap(label: string, mac: boolean): string {
  if (label === "Enter") return mac ? "↩" : "Invio";
  return label;
}

/** «⇧⌘F» on macOS, «Ctrl+Maiusc+F» elsewhere. */
export function formatCombo(c: Combo, mac: boolean = isMacPlatform()): string {
  const key = keyCap(c.label, mac);
  if (mac) return `${c.alt ? "⌥" : ""}${c.shift === true ? "⇧" : ""}${c.mod ? "⌘" : ""}${key}`;
  return [c.mod ? "Ctrl" : "", c.alt ? "Alt" : "", c.shift === true ? "Maiusc" : "", key]
    .filter(Boolean)
    .join("+");
}

/** Display text of a shortcut (tooltips and help dialog). */
export function shortcutLabel(id: ShortcutId, mac: boolean = isMacPlatform()): string {
  const s = getShortcut(id);
  if (s.combo) return formatCombo(s.combo, mac);
  return s.text ? (mac ? s.text.mac : s.text.other) : "";
}

/** Value of aria-keyshortcuts: «Meta+Shift+F» / «Control+Shift+F». */
export function ariaKeyShortcuts(
  id: ShortcutId,
  mac: boolean = isMacPlatform(),
): string | undefined {
  const c = getShortcut(id).combo;
  if (!c) return undefined;
  const key = c.label === "Enter" ? "Enter" : c.label;
  const parts = [
    c.mod ? (mac ? "Meta" : "Control") : "",
    c.alt ? "Alt" : "",
    c.shift === true ? "Shift" : "",
    key,
  ];
  return parts.filter(Boolean).join("+");
}

/** «Cerca nel manoscritto (⇧⌘F)». */
export function withShortcut(text: string, id: ShortcutId): string {
  const label = shortcutLabel(id);
  return label ? `${text} (${label})` : text;
}
