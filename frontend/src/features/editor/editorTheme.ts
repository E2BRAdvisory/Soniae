import type { Theme } from "@mui/material/styles";

export interface EditorLook {
  /** Text size in px (preferences, 14-24). */
  fontSize: number;
  /** Width of the text column in px (preferences, 600-1000). */
  width: number;
  /** Typewriter mode: room above and below the text so the first and last lines can reach the middle. */
  typewriter: boolean;
}

export const DEFAULT_LOOK: EditorLook = { fontSize: 17, width: 760, typewriter: false };

/** Class of the block that holds the cursor (focusPlugins.ts); Focus mode dims the others. */
export const CURRENT_BLOCK_CLASS = "soniae-current-block";

/**
 * Maps the Crepe color variables onto the MUI palette, so the editor follows
 * the light and dark theme without a second Crepe theme. Prose uses a serif
 * face; the column width and the text size come from the preferences.
 */
export const editorSx = (theme: Theme, look: EditorLook = DEFAULT_LOOK) => ({
  height: "100%",
  "& .milkdown": {
    "--crepe-color-background": theme.palette.background.paper,
    "--crepe-color-on-background": theme.palette.text.primary,
    "--crepe-color-surface": theme.palette.background.paper,
    "--crepe-color-surface-low": theme.palette.background.default,
    "--crepe-color-on-surface": theme.palette.text.primary,
    "--crepe-color-on-surface-variant": theme.palette.text.secondary,
    "--crepe-color-outline": theme.palette.divider,
    "--crepe-color-primary": theme.palette.primary.main,
    "--crepe-color-secondary": theme.palette.action.selected,
    "--crepe-color-on-secondary": theme.palette.text.primary,
    "--crepe-color-inverse": theme.palette.text.primary,
    "--crepe-color-on-inverse": theme.palette.background.paper,
    "--crepe-color-inline-code": theme.palette.error.main,
    "--crepe-color-error": theme.palette.error.main,
    "--crepe-color-hover": theme.palette.action.hover,
    "--crepe-color-selected": theme.palette.action.selected,
    "--crepe-color-inline-area": theme.palette.action.selected,
    "--crepe-font-default": 'Georgia, Cambria, "Times New Roman", Times, serif',
    "--crepe-font-title": 'Georgia, Cambria, "Times New Roman", Times, serif',
    "--crepe-base-font-size": `${look.fontSize}px`,
    height: "100%",
    background: "transparent",
  },
  // Quotes of the Reviewer (quoteHighlight.ts).
  "& .soniae-quote-highlight": {
    backgroundColor:
      theme.palette.mode === "dark" ? "rgba(255, 214, 10, 0.38)" : "rgba(255, 224, 0, 0.55)",
    borderRadius: 2,
    color: "inherit",
  },
  "& .milkdown .ProseMirror": {
    maxWidth: look.width,
    margin: "0 auto",
    padding: look.typewriter ? "40vh 24px 50vh" : "32px 24px 96px",
    minHeight: "100%",
    boxSizing: "border-box",
    lineHeight: 1.7,
  },
  // Focus mode: only the block with the cursor is at full strength.
  [`&[data-focus-mode="true"] .milkdown .ProseMirror > :not(.${CURRENT_BLOCK_CLASS})`]: {
    opacity: 0.45,
  },
  "@media (prefers-reduced-motion: no-preference)": {
    "& .milkdown .ProseMirror > *": { transition: "opacity 150ms ease" },
  },
});
