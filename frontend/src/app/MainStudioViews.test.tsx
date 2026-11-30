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
import { BibleCategory } from "../lib/backend";
import { EVENTS } from "../lib/events";
import {
  ProjectService,
  appError,
  bibleEntry,
  draft,
  emit,
  resetBackend,
  scene,
} from "../test/backend";
import { registerEditorSource, useSceneStore } from "../stores/sceneStore";
import { useBibleStore } from "../stores/bibleStore";
import { useProjectStore } from "../stores/projectStore";
import { useProjectMetaStore } from "../stores/projectMetaStore";
import { useTreeStore } from "../stores/treeStore";
import { useUiStore } from "../stores/uiStore";
import { App } from "./App";

// Stand-in for the lazy Milkdown chunk (see EditorPane.test.tsx).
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

const ANNA = bibleEntry({ id: "c1", category: BibleCategory.BibleCharacter, name: "Anna" });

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
  useProjectMetaStore.getState().reset();
  useUiStore.setState({ focusMode: false, navigatorOpen: true, inspectorOpen: true });
  useUiStore.getState().reset();
}

beforeEach(() => {
  resetBackend();
  resetStores();
  window.location.hash = "";
  ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/aperto.soniae", title: "Aperto" });
  ProjectService.GetProjectMeta.mockResolvedValue({ id: "p", title: "Aperto", pov: "", tense: "" });
  ProjectService.ListBible.mockResolvedValue([ANNA]);
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

async function openStudioWithScene() {
  render(<App />);
  await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "Ciao"));
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
  return await screen.findByRole("textbox", { name: "Testo della scena" });
}

describe("view switcher", () => {
  it("offers Manoscritto, Story Bible and Progetto as tabs", async () => {
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Manoscritto", "Story Bible", "Progetto"]);
    expect(screen.getByRole("tab", { name: "Manoscritto" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tabpanel", { name: "Manoscritto" })).toBeInTheDocument();
  });

  it("opens the Story Bible and the Project views; Navigator and Inspector hide outside the manuscript", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });

    await user.click(screen.getByRole("tab", { name: "Story Bible" }));
    expect(await screen.findByRole("region", { name: "Personaggi" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Story Bible" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Navigator" })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nascondi Navigator" })).toBeDisabled();

    await user.click(screen.getByRole("tab", { name: "Progetto" }));
    expect(await screen.findByRole("form", { name: "Progetto" })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Manoscritto" }));
    expect(screen.getByRole("navigation", { name: "Navigator" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Editor" })).toBeInTheDocument();
  });

  it("works from the keyboard", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
    screen.getByRole("tab", { name: "Manoscritto" }).focus();
    await user.keyboard("{ArrowRight}{Enter}");
    expect(
      await screen.findByRole("tab", { name: "Story Bible", selected: true }),
    ).toBeInTheDocument();
  });

  it("saves the open scene before leaving it and loses nothing on the way back", async () => {
    const user = userEvent.setup();
    const editor = await openStudioWithScene();
    fireEvent.change(editor, { target: { value: "Ciao, bozza non salvata" } });
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "Story Bible" }));
    await waitFor(() => expect(useUiStore.getState().view).toBe("bible"));
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith({
      sceneId: "s1",
      contentMd: "Ciao, bozza non salvata",
      expectedVersion: 1,
    });

    await user.click(screen.getByRole("tab", { name: "Manoscritto" }));
    const back = await screen.findByRole("textbox", { name: "Testo della scena" });
    expect(back).toHaveValue("Ciao, bozza non salvata");
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
  });

  it("saves the beat too when leaving the manuscript", async () => {
    const user = userEvent.setup();
    await openStudioWithScene();
    ProjectService.UpdateNode.mockImplementation(async (i: { id: string; beatPrompt: string }) => ({
      ...scene(i.id, "").node,
      beatPrompt: i.beatPrompt,
    }));
    fireEvent.change(screen.getByLabelText("Beat"), { target: { value: "Anna arriva" } });
    await user.click(screen.getByRole("tab", { name: "Progetto" }));
    await waitFor(() => expect(useUiStore.getState().view).toBe("project"));
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s1", beatPrompt: "Anna arriva" }),
    );
  });

  it("stays on the manuscript and says why when the draft cannot be saved", async () => {
    const user = userEvent.setup();
    const editor = await openStudioWithScene();
    fireEvent.change(editor, { target: { value: "testo da non perdere" } });
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));

    await user.click(screen.getByRole("tab", { name: "Story Bible" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("la vista non è cambiata");
    expect(useUiStore.getState().view).toBe("manuscript");
    expect(screen.getByRole("tab", { name: "Manoscritto" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("textbox", { name: "Testo della scena" })).toHaveValue(
      "testo da non perdere",
    );
  });

  it("an Inspector tag leads to its entry in the Story Bible view", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
    ProjectService.GetScene.mockResolvedValueOnce({ ...scene("s1", "Ciao"), bibleIds: ["c1"] });
    await act(async () => {
      await useSceneStore.getState().openScene("s1");
    });
    // The beat bar shows the same tag as a chip: this test goes through the Inspector.
    await user.click(
      await within(await screen.findByRole("complementary", { name: "Inspector" })).findByText(
        "Anna",
      ),
    );
    expect(await screen.findByRole("form", { name: "Scheda «Anna»" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Story Bible" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

describe("project change", () => {
  it("drops Story Bible, project and scene state and reloads the new project", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
    emit(EVENTS.projectChanged, { open: true, path: "/p/uno.soniae", title: "Uno" });
    await screen.findByRole("heading", { name: "Progetto: uno.soniae", level: 1 });
    await user.click(screen.getByRole("tab", { name: "Story Bible" }));
    await user.click(await screen.findByText("Anna"));
    expect(useBibleStore.getState().target).toEqual({ id: "c1" });
    await user.click(screen.getByRole("tab", { name: "Progetto" }));
    await screen.findByRole("form", { name: "Progetto" });
    expect(useProjectMetaStore.getState().meta).not.toBeNull();

    ProjectService.ListBible.mockResolvedValue([
      bibleEntry({ id: "n1", category: BibleCategory.BibleLocation, name: "Faro" }),
    ]);
    ProjectService.GetProjectMeta.mockResolvedValue({ id: "q", title: "Due", pov: "", tense: "" });
    emit(EVENTS.projectChanged, { open: true, path: "/p/due.soniae", title: "Due" });

    await screen.findByRole("heading", { name: "Progetto: due.soniae", level: 1 });
    expect(useUiStore.getState().view).toBe("manuscript");
    expect(useBibleStore.getState().target).toBeNull();
    await waitFor(() =>
      expect(useBibleStore.getState().entries.map((e) => e.name)).toEqual(["Faro"]),
    );
    expect(useProjectMetaStore.getState().meta).toBeNull();
    expect(useSceneStore.getState().sceneId).toBeNull();
  });
});
