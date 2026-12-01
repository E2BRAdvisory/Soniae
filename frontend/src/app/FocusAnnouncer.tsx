import { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import { visuallyHidden } from "../lib/a11y";
import { useUiStore } from "../stores/uiStore";

/** Tells assistive technology when Focus mode turns on or off (not at the first render). */
export function FocusAnnouncer() {
  const focusMode = useUiStore((s) => s.focusMode);
  const [message, setMessage] = useState("");
  const previous = useRef(focusMode);
  useEffect(() => {
    if (previous.current === focusMode) return;
    previous.current = focusMode;
    setMessage(focusMode ? "Modalità Focus attiva" : "Modalità Focus disattivata");
  }, [focusMode]);
  return (
    <Box role="status" aria-live="polite" sx={visuallyHidden}>
      {message}
    </Box>
  );
}
