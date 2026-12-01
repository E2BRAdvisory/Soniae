import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PipelineMode } from "../lib/backend";
import { ProjectService, draft, resetBackend, scene } from "../test/backend";
import { registerEditorSource, useSceneStore } from "../stores/sceneStore";
import { useBibleStore } from "../stores/bibleStore";
import { useProjectStore } from "../stores/projectStore";
import { usePipelineStore, type SceneJob } from "../stores/pipelineStore";
import { useStatsStore } from "../stores/statsStore";
import { useTreeStore } from "../stores/treeStore";
import { useUiStore } from "../stores/uiStore";
import { App } from "./App";
import { resetActionDedupe } from "./appActions";

// Stand-in for the lazy Milkdown chunk (see MainStudioViews.test.tsx).
vi.mock("../features/editor/MilkdownEditor", async () => {
  const React = await import("react");
  return {
    default: function FakeEditor(props: {
      initialValue: string;
      editorKey: number;
      onChange: (md: string, key: number) => void;
      onReady: (canonical: string, key: number) => void;
    }) {
      const ref = React.useRef<HTMLTextAreaElement>(null);
      const { initialValue, editorKey, onReady } = props;
      React.useEffect(() => {
        onReady(initialValue, editorKey);
        return registerEditorSource(editorKey, () => ref.current?.value ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return (
        <textarea
          ref={ref}
          aria-label="Testo della scena"
          defaultValue={initialValue}
          onChange={(e) => props.onChange(e.target.value, editorKey)}
        />
      );
    },
  };
});

function resetStores() {
  useProjectStore.setState({
    booted: false,
    project: null,
    recent: [],
    error: null,
    pendingCreate: null,
    busy: false,
    generation: 0,
  });
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useBibleStore.getState().reset();
  usePipelineStore.getState().reset();
  useStatsStore.getState().reset();
  useUiStore.setState({
    navigatorOpen: true,
    inspectorOpen: true,
    preferencesOpen: false,
    shortcutsOpen: false,
  });
  useUiStore.getState().reset();
  resetActionDedupe();
}

beforeEach(() => {
  resetBackend();
  resetStores();
  window.location.hash = "";
  ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/aperto.soniae", title: "Aperto" });
  ProjectService.GetProjectMeta.mockResolvedValue({ id: "p", title: "Aperto", pov: "", tense: "" });
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

async function openStudio(withScene = true) {
  render(<App />);
  await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
  if (!withScene) return null;
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "Ciao mondo"));
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
  return await screen.findByRole("textbox", { name: "Testo della scena" });
}

const focusButton = () => screen.getByRole("button", { name: /^(Esci da )?Focus$/ });
const focusBar = () => screen.queryByRole("region", { name: "Modalità Focus" });
const live = () =>
  screen
    .getAllByRole("status")
    .map((el) => el.textContent)
    .filter((t) => t?.startsWith("Modalità Focus"));

function job(over: Partial<SceneJob> = {}): SceneJob {
  return {
    jobId: "j1",
    mode: PipelineMode.ModeWriter,
    iteration: 0,
    maxLoops: null,
    status: "running",
    stage: "writing",
    proposal: "Testo proposto dal Writer",
    reasoning: "",
    startedAt: Date.now(),
    firstChunkAt: null,
    finishedAt: null,
    error: null,
    snapshotRevisionId: "",
    revisionId: "",
    model: "m",
    truncated: false,
    partial: false,
    stopping: false,
    cancelRequested: false,
    accepting: false,
    staleBase: false,
    actionError: null,
    confirmOverwrite: false,
    pendingMerged: null,
    ...over,
  };
}

describe("Focus mode", () => {
  it("hides the bars, the scene header, the beat and the notices, and shows the floating bar", async () => {
    const user = userEvent.setup();
    const editor = await openStudio();
    expect(screen.getByRole("banner")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Scena s1/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Beat della scena" })).toBeInTheDocument();
    expect(focusBar()).toBeNull();

    await user.click(focusButton());

    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(screen.queryByRole("heading", { name: /Scena s1/ })).toBeNull();
    expect(screen.queryByRole("region", { name: "Beat della scena" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Navigator" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();
    const bar = within(focusBar() as HTMLElement);
    expect(bar.getByRole("button", { name: "Esci da Focus" })).toBeInTheDocument();
    expect(bar.getByText(/parol/)).toBeInTheDocument();
    // The text is still the same element: nothing was remounted.
    expect(screen.getByRole("textbox", { name: "Testo della scena" })).toBe(editor);
  });

  it("puts the cursor in the editor on entering and announces it", async () => {
    const user = userEvent.setup();
    const editor = await openStudio();
    await user.click(focusButton());
    await waitFor(() => expect(editor).toHaveFocus());
    expect(live()).toEqual(["Modalità Focus attiva"]);
  });

  it("Escape leaves Focus and the keyboard focus goes back to the Focus button", async () => {
    const user = userEvent.setup();
    const editor = await openStudio();
    await user.click(focusButton());
    await waitFor(() => expect(editor).toHaveFocus());

    await user.keyboard("{Escape}");

    expect(useUiStore.getState().focusMode).toBe(false);
    expect(screen.getByRole("banner")).toBeInTheDocument();
    await waitFor(() => expect(focusButton()).toHaveFocus());
    expect(live()).toEqual(["Modalità Focus disattivata"]);
    expect(focusBar()).toBeNull();
  });

  it("the floating bar leaves Focus too", async () => {
    const user = userEvent.setup();
    await openStudio();
    await user.click(focusButton());
    await user.click(
      within(focusBar() as HTMLElement).getByRole("button", { name: "Esci da Focus" }),
    );
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("Escape belongs to an open dialog: it closes the dialog and Focus stays", async () => {
    const user = userEvent.setup();
    await openStudio();
    await user.click(focusButton());
    act(() => useUiStore.getState().openShortcuts());
    expect(
      await screen.findByRole("dialog", { name: "Scorciatoie da tastiera" }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(useUiStore.getState().shortcutsOpen).toBe(false));
    expect(useUiStore.getState().focusMode).toBe(true);
  });

  it("Escape already handled (an editor menu) does not leave Focus", async () => {
    const editor = (await openStudio()) as HTMLElement;
    act(() => useUiStore.getState().setFocusMode(true));
    const handled = (e: Event) => e.preventDefault();
    document.addEventListener("keydown", handled);
    fireEvent.keyDown(editor, { key: "Escape" });
    document.removeEventListener("keydown", handled);
    expect(useUiStore.getState().focusMode).toBe(true);

    fireEvent.keyDown(editor, { key: "Escape" });
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("is available only in the manuscript view with an open scene", async () => {
    await openStudio(false);
    expect(focusButton()).toBeDisabled();
    fireEvent.keyDown(window, { key: "Enter", code: "Enter", ctrlKey: true, shiftKey: true });
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("ends when the scene goes away", async () => {
    await openStudio();
    act(() => useUiStore.getState().setFocusMode(true));
    expect(focusBar()).not.toBeNull();
    act(() => useSceneStore.getState().reset());
    await waitFor(() => expect(useUiStore.getState().focusMode).toBe(false));
    expect(screen.getByRole("banner")).toBeInTheDocument();
  });

  it("keeps the AI proposal visible while a stream runs", async () => {
    await openStudio();
    act(() => usePipelineStore.setState({ byScene: { s1: job() } }));
    act(() => useUiStore.getState().setFocusMode(true));
    expect(screen.getByText("Testo proposto dal Writer")).toBeVisible();
    expect(screen.getByText("La tua bozza (sola lettura)")).toBeInTheDocument();
  });

  it("does not hide what would have been told by the hidden bars: save failures and why Genera did not start", async () => {
    await openStudio();
    act(() => useUiStore.getState().setFocusMode(true));
    expect(screen.queryByRole("alert")).toBeNull();

    act(() => useSceneStore.setState({ saveStatus: "error", saveError: "disco pieno" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Salvataggio non riuscito: disco pieno",
    );

    act(() =>
      usePipelineStore.setState({ startNotice: { sceneId: "s1", text: "Il beat è vuoto." } }),
    );
    expect(within(focusBar() as HTMLElement).getByText("Il beat è vuoto.")).toBeInTheDocument();
  });
});

describe("global shortcuts and skip link", () => {
  it("Cmd/Ctrl+Shift+Enter toggles Focus, Cmd/Ctrl+Shift+1 and 2 the panels", async () => {
    await openStudio();
    fireEvent.keyDown(window, { key: "Enter", code: "Enter", metaKey: true, shiftKey: true });
    expect(useUiStore.getState().focusMode).toBe(true);
    fireEvent.keyDown(window, { key: "Enter", code: "Enter", metaKey: true, shiftKey: true });
    expect(useUiStore.getState().focusMode).toBe(false);

    fireEvent.keyDown(window, { key: "!", code: "Digit1", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("navigation", { name: "Navigator" })).toBeNull();
    fireEvent.keyDown(window, { key: "@", code: "Digit2", ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole("complementary", { name: "Inspector" })).toBeNull();
  });

  it("«Vai all'editor» is the first stop of the Tab order and moves the cursor into the text", async () => {
    const user = userEvent.setup();
    const editor = await openStudio();
    await user.tab();
    const skip = screen.getByRole("button", { name: "Vai all'editor" });
    expect(skip).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(editor).toHaveFocus();
  });

  it("the skip link falls back to the main area when the view has no editor", async () => {
    const user = userEvent.setup();
    await openStudio(false);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(document.getElementById("main-content")).toHaveFocus();
  });

  it("Cmd/Ctrl+/ opens the shortcuts dialog even without a project", async () => {
    ProjectService.GetOpenProject.mockResolvedValue(null);
    render(<App />);
    await waitFor(() => expect(useProjectStore.getState().booted).toBe(true));
    fireEvent.keyDown(window, { key: "/", ctrlKey: true });
    expect(
      await screen.findByRole("dialog", { name: "Scorciatoie da tastiera" }),
    ).toBeInTheDocument();
  });
});
