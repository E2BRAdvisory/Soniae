import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { App } from "./app/App";
import { MODE_STORAGE_KEY, theme } from "./app/theme";
import { ThemeSync } from "./app/ThemeSync";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <ThemeProvider theme={theme} defaultMode="system" modeStorageKey={MODE_STORAGE_KEY}>
      <CssBaseline enableColorScheme />
      <ThemeSync />
      <App />
    </ThemeProvider>
  </StrictMode>,
);
