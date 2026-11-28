import { describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { theme } from "../../app/theme";
import MilkdownEditor from "./MilkdownEditor";

// Smoke test of the real Crepe editor under jsdom: it mounts, reports the
// canonical form of the loaded text as baseline and exposes a prose editor.
describe("MilkdownEditor (real Crepe)", () => {
  it("mounts, reports the canonical baseline and cleans up", async () => {
    const onReady = vi.fn();
    const onChange = vi.fn();
    const { container, unmount } = render(
      <ThemeProvider theme={theme}>
        <MilkdownEditor
          initialValue={"Ciao   \n\n\nmondo, l’alba"}
          editorKey={3}
          onChange={onChange}
          onReady={onReady}
        />
      </ThemeProvider>,
    );
    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(onReady).toHaveBeenCalledWith("Ciao\n\nmondo, l’alba\n", 3);
    const pm = container.querySelector(".ProseMirror");
    expect(pm).not.toBeNull();
    expect(pm?.getAttribute("aria-label")).toBe("Testo della scena");
    expect(pm?.getAttribute("role")).toBe("textbox");
    // Loading the text is not an edit.
    expect(onChange).not.toHaveBeenCalled();
    unmount();
  });

  it("reports an empty baseline for an empty scene, so opening it never saves", async () => {
    const onReady = vi.fn();
    render(
      <ThemeProvider theme={theme}>
        <MilkdownEditor initialValue="" editorKey={1} onChange={vi.fn()} onReady={onReady} />
      </ThemeProvider>,
    );
    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(onReady.mock.calls[0][0].trim()).toBe("");
  });

  it("survives an unmount before the editor is created (StrictMode double mount)", async () => {
    const onReady = vi.fn();
    const { unmount } = render(
      <ThemeProvider theme={theme}>
        <MilkdownEditor initialValue="x" editorKey={1} onChange={vi.fn()} onReady={onReady} />
      </ThemeProvider>,
    );
    unmount();
    await new Promise((r) => setTimeout(r, 300));
    expect(onReady).not.toHaveBeenCalled();
  });
});
