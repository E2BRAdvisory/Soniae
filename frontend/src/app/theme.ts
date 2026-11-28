import { createTheme } from "@mui/material/styles";

/** Light and dark theme, selected from the OS preference. */
export const theme = createTheme({
  colorSchemes: {
    light: { palette: { background: { default: "#faf8f4" } } },
    dark: true,
  },
  typography: {
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  },
});
