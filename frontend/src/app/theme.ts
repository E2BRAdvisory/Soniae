import { alpha, createTheme } from "@mui/material/styles";
import { BRAND, BRAND_INK, FONT_SANS, FONT_SERIF } from "../brand/brand";
import { FONT_FACES } from "../brand/fonts";

/** Key under which MUI keeps the chosen mode; index.html reads it to paint the right background early. */
export const MODE_STORAGE_KEY = "soniae-mode";

/**
 * Light and dark theme from the Soniae palette (src/brand, ADR 0020). The mode follows the
 * «Preferenze» choice (app/ThemeSync), «system» the OS. Every text color reaches WCAG AA
 * (4.5:1) on both backgrounds of its scheme (app/theme.test.ts): on the light backgrounds
 * amber and coral are too pale for text, so the darker BRAND_INK shades take their place.
 * Keep the backgrounds in sync with index.html and services.WindowBackground
 * (light #FAF9F6, dark #111C33). The palettes of the two schemes are exported for the test.
 */
export const SCHEME_PALETTES = {
  light: {
    primary: { main: BRAND.navy, contrastText: BRAND.parchment },
    secondary: { main: BRAND_INK.amber, contrastText: "#FFFFFF" },
    error: { main: BRAND_INK.coral },
    warning: { main: BRAND_INK.amber },
    success: { main: "#2E6B3C" },
    info: { main: "#2D5B8C" },
    background: { default: BRAND.parchment, paper: "#FFFFFF" },
    text: { primary: BRAND.navy, secondary: "#4A5368", disabled: "#7D8496" },
    divider: alpha(BRAND.navy, 0.14),
    action: { selected: alpha(BRAND.amber, 0.18), hover: alpha(BRAND.navy, 0.05) },
  },
  dark: {
    primary: { main: BRAND.amber, contrastText: BRAND.navy },
    secondary: { main: BRAND.coral, contrastText: BRAND.navy },
    error: { main: "#F08C73" },
    warning: { main: "#E9B160" },
    success: { main: "#8FD19E" },
    info: { main: "#9EC3E6" },
    background: { default: BRAND.navy, paper: "#1A2742" },
    text: { primary: BRAND.parchment, secondary: "#C7CDDA", disabled: "#8790A6" },
    divider: alpha(BRAND.parchment, 0.14),
    action: { selected: alpha(BRAND.amber, 0.2), hover: alpha(BRAND.parchment, 0.06) },
  },
} as const;

export const theme = createTheme({
  colorSchemes: {
    light: { palette: SCHEME_PALETTES.light },
    dark: { palette: SCHEME_PALETTES.dark },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: FONT_SANS,
    // Editorial headings in the serif of the prose; the UI stays in the sans.
    h1: { fontFamily: FONT_SERIF, fontWeight: 600 },
    h2: { fontFamily: FONT_SERIF, fontWeight: 600 },
    h3: { fontFamily: FONT_SERIF, fontWeight: 600 },
    h4: { fontFamily: FONT_SERIF, fontWeight: 600 },
    button: { textTransform: "none", fontWeight: 600 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        "@font-face": FONT_FACES,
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
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTab: { styleOverrides: { root: { textTransform: "none" } } },
  },
});
