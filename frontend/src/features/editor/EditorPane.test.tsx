import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { act, fireEvent, render, screen } from "@testing-library/react";
import { NodeType } from "../../lib/backend";
import {
  ProjectService,
  appError,
  draft,
  node,
  resetBackend,
  scene,
  treeNode,
} from "../../test/backend";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { AUTOSAVE_DELAY_MS, registerEditorSource, useSceneStore } from "../../stores/sceneStore";
import { useStatsStore } from "../../stores/statsStore";
import { useTreeStore } from "../../stores/treeStore";
import { EditorPane } from "./EditorPane";

// Stand-in for the lazy Milkdown chunk: a textarea wired like the real editor
// (baseline on mount, change callback, text source for flush()).
vi.mock("./MilkdownEditor", async () => {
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

/** Lets lazy imports, promises and (optionally) transitions finish under fake timers. */
async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function openScene(id = "s1", content = "Ciao mondo", version = 1) {
  ProjectService.GetScene.mockResolvedValueOnce(scene(id, content, version));
  await act(async () => {
    await useSceneStore.getState().openScene(id);
  });
}

// hidden: behind a modal dialog the editor is aria-hidden, but still there.
const editor = () => screen.getByRole("textbox", { name: "Testo della scena", hidden: true });
const type = (text: string) => fireEvent.change(editor(), { target: { value: text } });

beforeEach(async () => {
  // Resolve the (mocked) lazy chunk once so React.lazy settles in microtasks.
  await import("./MilkdownEditor");
  vi.useFakeTimers({ shouldAdvanceTime: false });
  resetBackend();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useStatsStore.getState().reset();
  useRevisionsStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EditorPane", () => {
  it("asks to select a scene when none is open", () => {
    render(<EditorPane />);
    expect(screen.getByText(/Seleziona una scena/)).toBeInTheDocument();
  });

  it("loads the editor lazily with the stored draft", async () => {
    render(<EditorPane />);
    await openScene("s1", "Ciao mondo");
    await settle();
    expect(screen.getByRole("textbox", { name: "Testo della scena" })).toHaveValue("Ciao mondo");
    expect(screen.getByRole("heading", { name: "Scena s1" })).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Salvato");
  });

  it("heads the scene with Capitolo N — Scena M (Revisione vK) and shows the beat bar", async () => {
    useTreeStore.setState({
      tree: [
        treeNode({ id: "a1", type: NodeType.NodeAct }, [
          treeNode({ id: "c1", type: NodeType.NodeChapter, parentId: "a1" }, [
            treeNode({ id: "s0", parentId: "c1" }),
          ]),
          treeNode({ id: "c2", type: NodeType.NodeChapter, parentId: "a1" }, [
            treeNode({ id: "sx", parentId: "c2" }),
            treeNode({ id: "s1", parentId: "c2" }),
          ]),
        ]),
      ],
    });
    ProjectService.GetScene.mockResolvedValueOnce({
      node: node({ id: "s1", title: "Scena s1", beatPrompt: "Anna entra", activeRevisionId: "r2" }),
      draft: draft("s1", "Ciao", 1),
      bibleIds: null,
    });
    render(<EditorPane />);
    await act(async () => {
      await useSceneStore.getState().openScene("s1");
    });
    await settle();
    // No revision list yet: no «Revisione».
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      /^Capitolo 2 — Scena 2 · Scena s1$/,
    );
    expect(screen.getByRole("heading", { name: "BEAT SCENA 2.2" })).toBeInTheDocument();
    expect(screen.getByText("Anna entra")).toBeInTheDocument();

    act(() => {
      useRevisionsStore.setState({
        sceneId: "s1",
        status: "ready",
        items: [
          { id: "r1", versionNum: 1 },
          { id: "r2", versionNum: 3 },
        ] as never,
      });
    });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Capitolo 2 — Scena 2 (Revisione v3)",
    );
  });

  it("shows Modifiche non salvate, then Salvataggio… and Salvato after 3 s", async () => {
    render(<EditorPane />);
    await openScene("s1", "uno", 3);
    await settle();
    screen.getByRole("textbox");

    type("uno due");
    expect(screen.getByText("Modifiche non salvate")).toBeInTheDocument();
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith({
      sceneId: "s1",
      contentMd: "uno due",
      expectedVersion: 3,
    });
    expect(screen.getByText("Salvato")).toBeInTheDocument();
  });

  it("saves right away when the editor loses focus", async () => {
    render(
      <>
        <EditorPane />
        <button>fuori</button>
      </>,
    );
    await openScene();
    await settle();
    screen.getByRole("textbox");
    editor().focus();
    type("Ciao mondo, ancora");
    await act(async () => {
      screen.getByRole("button", { name: "fuori" }).focus();
    });
    await settle();
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(ProjectService.SaveDraft.mock.calls[0][0].contentMd).toBe("Ciao mondo, ancora");
  });

  it("flushes on scene change", async () => {
    render(<EditorPane />);
    await openScene("s1", "uno");
    await settle();
    screen.getByRole("textbox");
    type("uno modificato");
    await openScene("s2", "due");
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ sceneId: "s1", contentMd: "uno modificato" }),
    );
    await settle();
    expect(screen.getByRole("heading", { name: "Scena s2" })).toBeInTheDocument();
    expect(editor()).toHaveValue("due");
  });

  it("shows Errore with the reason and a working Riprova", async () => {
    render(<EditorPane />);
    await openScene();
    await settle();
    screen.getByRole("textbox");
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("no_project_open"));
    type("nuovo testo");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
      /Errore: Nessun progetto aperto/,
    );

    await act(async () => {
      screen.getByRole("button", { name: "Riprova" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Salvato")).toBeInTheDocument();
  });

  it("«Salva versione» saves the draft, snapshots and confirms", async () => {
    render(<EditorPane />);
    await openScene();
    await settle();
    screen.getByRole("textbox");
    type("Ciao mondo!");
    ProjectService.SnapshotScene.mockResolvedValue({ versionNum: 4 });
    await act(async () => {
      screen.getByRole("button", { name: "Salva versione" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.SaveDraft).toHaveBeenCalled();
    expect(ProjectService.SnapshotScene).toHaveBeenCalledWith("s1");
    await settle();
    expect(screen.getByText("Versione 4 salvata.")).toBeInTheDocument();
  });

  it("keeps the text on draft_conflict and lets the author choose", async () => {
    render(<EditorPane />);
    await openScene("s1", "base", 1);
    await settle();
    screen.getByRole("textbox");
    type("base mia");
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("draft_conflict"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "base altrui", 6));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });

    await settle();
    const dialog = screen.getByRole("dialog", { name: "La bozza è stata modificata altrove" });
    expect(dialog).toBeInTheDocument();
    // Behind the dialog the author's text is untouched.
    expect(editor()).toHaveValue("base mia");

    await act(async () => {
      screen.getByRole("button", { name: "Mantieni il mio testo" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.SaveDraft).toHaveBeenLastCalledWith({
      sceneId: "s1",
      contentMd: "base mia",
      expectedVersion: 6,
    });
    await settle(600);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Salvato")).toBeInTheDocument();
  });

  it("«Usa la versione salvata» loads it and leaves the local text copyable", async () => {
    render(<EditorPane />);
    await openScene("s1", "base", 1);
    await settle();
    screen.getByRole("textbox");
    type("base mia");
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("draft_conflict"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "base altrui", 6));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    await settle();
    screen.getByRole("dialog");
    await act(async () => {
      screen.getByRole("button", { name: "Usa la versione salvata" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });

    await settle();
    expect(screen.getByRole("textbox", { name: "Testo locale scartato" })).toHaveValue("base mia");
    expect(editor()).toHaveValue("base altrui");
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => {
      screen.getByRole("button", { name: "Copia testo" }).click();
    });
    expect(writeText).toHaveBeenCalledWith("base mia");
    await act(async () => {
      screen.getByRole("button", { name: "Chiudi" }).click();
    });
    await settle(600);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a load error with a retry", async () => {
    render(<EditorPane />);
    ProjectService.GetScene.mockRejectedValueOnce(appError("not_found"));
    await act(async () => {
      await useSceneStore.getState().openScene("s7");
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/non trovato/);
    ProjectService.GetScene.mockResolvedValueOnce(scene("s7", "ok"));
    await act(async () => {
      screen.getByRole("button", { name: "Riprova" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(screen.getByRole("textbox")).toHaveValue("ok");
  });
});
