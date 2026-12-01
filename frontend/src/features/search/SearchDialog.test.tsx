import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));
vi.mock("../../lib/canonicalize", () => ({
  canonicalize: vi.fn(async (md: string) => md.trim()),
}));

import { afterEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ProjectService, appError, draft, resetBackend, scene } from "../../test/backend";
import { useGlobalShortcuts } from "../../app/useGlobalShortcuts";
import { useProjectStore } from "../../stores/projectStore";
import { registerEditorSource, useSceneStore } from "../../stores/sceneStore";
import { useReviewerStore } from "../../stores/reviewerStore";
import { SEARCH_DEBOUNCE_MS, SEARCH_LIMIT, useSearchStore } from "../../stores/searchStore";
import { useTreeStore } from "../../stores/treeStore";
import { useUiStore } from "../../stores/uiStore";
import { SearchDialog } from "./SearchDialog";

function Harness() {
  useGlobalShortcuts();
  return <SearchDialog />;
}

const HITS = [
  { sceneId: "s2", title: "L'arrivo", snippet: "…incontrò l'«amico» di Anna al porto…" },
  { sceneId: "s3", title: "La partenza", snippet: "…salutò l'«amico» sul molo…" },
];

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const input = () => screen.getByRole("combobox", { name: "Cerca" });

async function type(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  await advance(SEARCH_DEBOUNCE_MS);
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  resetBackend();
  useProjectStore.setState({ project: { path: "/p/a.soniae", title: "A" } });
  useSearchStore.getState().reset();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useReviewerStore.getState().reset();
  useUiStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
  ProjectService.GetScene.mockImplementation(async (id: string) => scene(id, `Testo di ${id}`));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("global search: shortcut", () => {
  it("Cmd/Ctrl+Shift+F opens the dialog with the input focused", async () => {
    render(<Harness />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const ev = new KeyboardEvent("keydown", {
      key: "F",
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    act(() => void window.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog", { name: "Cerca nel manoscritto" })).toBeInTheDocument();
    expect(input()).toHaveFocus();

    act(() => useSearchStore.getState().closeDialog());
    await advance(300);
    const mac = new KeyboardEvent("keydown", { key: "f", metaKey: true, shiftKey: true });
    act(() => void window.dispatchEvent(mac));
    expect(useSearchStore.getState().open).toBe(true);
  });

  it("ignores other combinations and IME composition", () => {
    render(<Harness />);
    for (const init of [
      { key: "f", ctrlKey: true },
      { key: "F", shiftKey: true },
      { key: "F", ctrlKey: true, shiftKey: true, altKey: true },
      { key: "F", ctrlKey: true, shiftKey: true, isComposing: true },
    ]) {
      act(() => void window.dispatchEvent(new KeyboardEvent("keydown", init)));
    }
    expect(useSearchStore.getState().open).toBe(false);
  });

  it("releases the listener on unmount", () => {
    const { unmount } = render(<Harness />);
    unmount();
    act(
      () =>
        void window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true }),
        ),
    );
    expect(useSearchStore.getState().open).toBe(false);
  });
});

describe("global search: results", () => {
  beforeEach(() => {
    ProjectService.Search.mockResolvedValue(HITS);
  });

  it("waits 200 ms after the last keystroke and searches once", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    fireEvent.change(input(), { target: { value: "a" } });
    await advance(100);
    fireEvent.change(input(), { target: { value: "am" } });
    await advance(100);
    fireEvent.change(input(), { target: { value: "ami" } });
    await advance(SEARCH_DEBOUNCE_MS - 1);
    expect(ProjectService.Search).not.toHaveBeenCalled();
    expect(screen.getByText("Ricerca in corso…")).toBeInTheDocument();
    await advance(1);
    expect(ProjectService.Search).toHaveBeenCalledTimes(1);
    expect(ProjectService.Search).toHaveBeenCalledWith("ami", SEARCH_LIMIT);
    expect(screen.getByText("2 risultati.")).toBeInTheDocument();
  });

  it("shows the title and the matched terms highlighted as <mark>", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    const options = within(
      screen.getByRole("listbox", { name: "Risultati della ricerca" }),
    ).getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent("L'arrivo");
    const mark = options[0].querySelector("mark") as HTMLElement;
    expect(mark).toHaveTextContent("amico");
    expect(options[0]).toHaveTextContent("…incontrò l'amico di Anna al porto…");
  });

  it("says when nothing matches and shows search errors", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    ProjectService.Search.mockResolvedValueOnce(null);
    await type("zzz");
    expect(screen.getByText("Nessun risultato per «zzz».")).toBeInTheDocument();

    ProjectService.Search.mockRejectedValueOnce(appError("internal"));
    await type("qqq");
    expect(screen.getByRole("status")).not.toHaveTextContent("zzz");
    expect(useSearchStore.getState().status).toBe("error");
    expect(useSearchStore.getState().results).toEqual([]);
  });

  it("an empty box clears the results and searches nothing", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    ProjectService.Search.mockClear();
    await type("   ");
    expect(ProjectService.Search).not.toHaveBeenCalled();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("ignores a slow answer for text that is no longer in the box", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    let resolveOld: (v: unknown) => void = () => {};
    ProjectService.Search.mockReturnValueOnce(new Promise((r) => (resolveOld = r)));
    await type("vecchia");
    ProjectService.Search.mockResolvedValueOnce([HITS[1]]);
    await type("nuova");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await act(async () => {
      resolveOld(HITS);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option")).toHaveTextContent("La partenza");
  });

  it("drops a pending search when the dialog closes", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    fireEvent.change(input(), { target: { value: "amico" } });
    act(() => useSearchStore.getState().closeDialog());
    await advance(SEARCH_DEBOUNCE_MS * 2);
    expect(ProjectService.Search).not.toHaveBeenCalled();
  });
});

describe("global search: keyboard and jump", () => {
  beforeEach(() => {
    ProjectService.Search.mockResolvedValue(HITS);
  });

  it("arrows move the selection (wrapping) and Enter opens the selected scene in the manuscript", async () => {
    useUiStore.getState().setView("bible");
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    expect(input()).toHaveAttribute("aria-activedescendant", "search-hit-0");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(input()).toHaveAttribute("aria-activedescendant", "search-hit-1");
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(input()).toHaveAttribute("aria-activedescendant", "search-hit-0");
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(input()).toHaveAttribute("aria-activedescendant", "search-hit-1");

    await act(async () => {
      fireEvent.keyDown(input(), { key: "Enter" });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.GetScene).toHaveBeenCalledWith("s3");
    expect(useUiStore.getState().view).toBe("manuscript");
    expect(useSceneStore.getState().sceneId).toBe("s3");
    expect(useTreeStore.getState().selectedId).toBe("s3");
    expect(useSearchStore.getState().open).toBe(false);
  });

  it("does not open on Enter during IME composition", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.keyDown(input(), { key: "Enter", isComposing: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.GetScene).not.toHaveBeenCalled();
  });

  it("a click opens the scene", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(useSceneStore.getState().sceneId).toBe("s2");
    expect(useSearchStore.getState().open).toBe(false);
  });

  it("stays open and says why when the text of the open scene cannot be saved", async () => {
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "base"));
    await act(async () => {
      await useSceneStore.getState().openScene("s1");
    });
    const key = useSceneStore.getState().editorKey;
    const off = registerEditorSource(key, () => "testo non salvato");
    useSceneStore.getState().setBaseline("base", key);
    useSceneStore.getState().setContent("testo non salvato", key);
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));

    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/non è stato salvato/);
    expect(useSceneStore.getState().sceneId).toBe("s1");
    expect(input()).toBeEnabled();
    off();
  });

  it("asks the editor to highlight the first term at once when the scene is already open", async () => {
    ProjectService.GetScene.mockResolvedValueOnce(scene("s2", "Testo di s2"));
    await act(async () => {
      await useSceneStore.getState().openScene("s2");
    });
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(useReviewerStore.getState().highlight?.quotes).toEqual(["amico"]);
  });

  it("for a scene that is not open the editor claims the term when it is created", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]);
      await vi.advanceTimersByTimeAsync(0);
    });
    // The editor of the new scene is not there yet: nothing requested, the term waits for it.
    expect(useReviewerStore.getState().highlight).toBeNull();
    expect(useSearchStore.getState().takePendingHighlight("altra")).toBeNull();
  });

  it("a pending highlight is claimed once and expires", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[0]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(useSearchStore.getState().takePendingHighlight("s2")).toBe("amico");
    expect(useSearchStore.getState().takePendingHighlight("s2")).toBeNull();

    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    await act(async () => {
      fireEvent.click(screen.getAllByRole("option")[1]);
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(11_000);
    expect(useSearchStore.getState().takePendingHighlight("s3")).toBeNull();
  });

  it("reset drops the query, the results and a jump in flight", async () => {
    render(<Harness />);
    act(() => useSearchStore.getState().openDialog());
    await type("amico");
    act(() => useSearchStore.getState().reset());
    expect(useSearchStore.getState()).toMatchObject({
      open: false,
      query: "",
      results: [],
      status: "idle",
    });
  });
});
