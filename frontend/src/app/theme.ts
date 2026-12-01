import { createTheme } from "@mui/material/styles";

/** Key under which MUI keeps the chosen mode; index.html reads it to paint the right background early. */
export const MODE_STORAGE_KEY = "soniae-mode";

/**
 * Light and dark theme. The mode follows the «Preferenze» choice (app/ThemeSync), «system» the OS.
 * Colors are picked for WCAG AA (4.5:1) for text on both backgrounds and for the diff marks
 * (green/red 28% over the paper, see features/diff/DiffView). Keep the backgrounds in sync
 * with index.html (light #faf8f4, dark #121212).
 */
export const theme = createTheme({
  colorSchemes: {
    light: {
      palette: {
        primary: { main: "#1f5fbf" },
        error: { main: "#c62828" },
        warning: { main: "#9a4f00" },
        success: { main: "#1b6e2f" },
        info: { main: "#0b5f9e" },
        background: { default: "#faf8f4", paper: "#ffffff" },
        text: { primary: "#1c1b19", secondary: "#57534c", disabled: "#8a867e" },
        divider: "rgba(28, 27, 25, 0.16)",
      },
    },
    dark: {
      palette: {
        primary: { main: "#8ab4f8" },
        error: { main: "#f28b82" },
        warning: { main: "#f0b252" },
        success: { main: "#7fd18b" },
        info: { main: "#7fc3f0" },
        background: { default: "#121212", paper: "#1e1e1e" },
        text: { primary: "#ece9e2", secondary: "#b4b0a7", disabled: "#7c786f" },
        divider: "rgba(236, 233, 226, 0.16)",
      },
    },
  },
  typography: {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // prefers-reduced-motion: no transitions, no smooth scrolling, no ripple. Spinners keep
        // turning: they tell that something is running.
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            transitionDuration: "0.01ms !important",
            transitionDelay: "0ms !important",
            scrollBehavior: "auto !important",
          },
          ".MuiTouchRipple-root *": { animation: "none !important" },
        },
      },
    },
  },
});
