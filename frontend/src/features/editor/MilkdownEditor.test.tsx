import { describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { theme } from "../../app/theme";
import { useReviewerStore } from "../../stores/reviewerStore";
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

  it("highlights a Reviewer quote with a decoration, reports the matches and stops on unmount", async () => {
    useReviewerStore.getState().reset();
    const onReady = vi.fn();
    const onChange = vi.fn();
    const { container, unmount } = render(
      <ThemeProvider theme={theme}>
        <MilkdownEditor
          initialValue={"Marta aprì la porta.\n\nFuori pioveva forte."}
          editorKey={1}
          onChange={onChange}
          onReady={onReady}
          readOnly
        />
      </ThemeProvider>,
    );
    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1), { timeout: 5000 });

    act(() => useReviewerStore.getState().requestHighlight(["APRÌ  la porta", "pioveva forte"]));
    await waitFor(() =>
      expect(
        [...container.querySelectorAll(".soniae-quote-highlight")].map((e) => e.textContent),
      ).toEqual(["aprì la porta", "pioveva forte"]),
    );
    expect(useReviewerStore.getState().highlightMatches).toBe(2);
    // A decoration is not an edit: the text of the author is untouched.
    expect(onChange).not.toHaveBeenCalled();

    act(() => useReviewerStore.getState().requestHighlight(["frase che non c'è"]));
    await waitFor(() => expect(useReviewerStore.getState().highlightMatches).toBe(0));
    expect(container.querySelector(".soniae-quote-highlight")).toBeNull();

    act(() => useReviewerStore.getState().clearHighlight());
    unmount();
    // After unmount the subscription is gone: a request is not applied anywhere.
    act(() => useReviewerStore.getState().requestHighlight(["porta"]));
    expect(useReviewerStore.getState().highlightMatches).toBeNull();
  });
});
