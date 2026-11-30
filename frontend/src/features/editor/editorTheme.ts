import type { Theme } from "@mui/material/styles";

/**
 * Maps the Crepe color variables onto the MUI palette, so the editor follows
 * the light and dark theme without a second Crepe theme. Prose uses a serif
 * face; the column is capped for a comfortable line length.
 */
export const editorSx = (theme: Theme) => ({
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
    "--crepe-base-font-size": "17px",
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
    maxWidth: 760,
    margin: "0 auto",
    padding: "32px 24px 96px",
    minHeight: "100%",
    boxSizing: "border-box",
    lineHeight: 1.7,
  },
});
