import { useEffect } from "react";
import { useColorScheme } from "@mui/material/styles";
import { themeChoice, useUiPrefsStore } from "../stores/uiPrefsStore";

/**
 * Applies the theme of the preferences (system, light or dark) to MUI. It waits for the backend
 * value: until then the mode MUI cached on the last run is kept, so the window does not flash.
 * Rendered inside the ThemeProvider (main.tsx), once per window.
 */
export function ThemeSync() {
  const { setMode } = useColorScheme();
  const ready = useUiPrefsStore((s) => s.status === "ready");
  const theme = useUiPrefsStore((s) => s.prefs.theme);
  useEffect(() => {
    if (ready) setMode(themeChoice(theme));
  }, [ready, theme, setMode]);
  return null;
}
