import { Button } from "@mui/material";
import { focusEditor } from "./focusMode";

/**
 * «Vai all'editor»: the first focusable element of the window, visible only while it has the
 * focus. It is a button, not an anchor: the app routes on the URL hash.
 */
export function SkipLink() {
  return (
    <Button
      variant="contained"
      size="small"
      onClick={() => focusEditor()}
      sx={{
        position: "fixed",
        top: 8,
        left: 8,
        zIndex: "tooltip",
        transform: "translateY(-200%)",
        "&:focus-visible": { transform: "none" },
      }}
    >
      Vai all'editor
    </Button>
  );
}
