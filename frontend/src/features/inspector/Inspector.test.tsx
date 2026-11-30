import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach } from "vitest";
import { AuthorType, BibleCategory, NodeType, SceneStatus } from "../../lib/backend";
import {
  ProjectService,
  StudioService,
  appError,
  bibleEntry,
  node,
  resetBackend,
  scene,
  treeNode,
} from "../../test/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { AUTOSAVE_DELAY_MS, BEAT_SAVE_DELAY_MS, useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { useUiStore } from "../../stores/uiStore";
import { Inspector } from "./Inspector";

const ANNA = bibleEntry({ id: "c1", category: BibleCategory.BibleCharacter, name: "Anna" });
const TORRE = bibleEntry({ id: "l1", category: BibleCategory.BibleLocation, name: "La torre" });

function sceneWith(
  id: string,
  over: Partial<ReturnType<typeof node>> = {},
  bibleIds: string[] = [],
) {
  const s = scene(id, "testo");
  return { ...s, node: { ...s.node, ...over }, bibleIds };
}

async function openScene(
  id = "s1",
  over: Partial<ReturnType<typeof node>> = {},
  bibleIds: string[] = [],
) {
  ProjectService.GetScene.mockResolvedValueOnce(sceneWith(id, over, bibleIds));
  await act(async () => {
    await useSceneStore.getState().openScene(id);
  });
}

const user = () => userEvent.setup({ advanceTimers: (ms) => void vi.advanceTimersByTime(ms) });

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  // shouldAdvanceTime: findBy* and user-event wait on timers.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  resetBackend();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useBibleStore.getState().reset();
  useRevisionsStore.getState().reset();
  useUiStore.getState().reset();
  useBibleStore.setState({ entries: [ANNA, TORRE], status: "ready" });
  ProjectService.UpdateNode.mockImplementation(
    async (i: {
      id: string;
      title: string | null;
      beatPrompt: string | null;
      status: SceneStatus | null;
    }) =>
      node({
        id: i.id,
        title: i.title ?? "Scena " + i.id,
        beatPrompt: i.beatPrompt ?? "",
        status: i.status ?? SceneStatus.StatusDraft,
      }),
  );
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) => ({
      sceneId: i.sceneId,
      contentMd: i.contentMd,
      baseRevisionId: null,
      draftVersion: i.expectedVersion + 1,
      updatedAt: "x",
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Inspector: empty and container states", () => {
  it("asks to select a scene when none is open", () => {
    render(<Inspector />);
    expect(screen.getByText(/Seleziona una scena/)).toBeInTheDocument();
  });

  it("shows title and read-only summary of a selected chapter", () => {
    useTreeStore.setState({
      tree: [
        treeNode({ id: "a1", type: NodeType.NodeAct, title: "Atto uno" }, [
          treeNode(
            { id: "c1", type: NodeType.NodeChapter, title: "Capitolo uno", summary: "Anna parte." },
            [],
          ),
          treeNode({ id: "c2", type: NodeType.NodeChapter, title: "Capitolo due" }, []),
        ]),
      ],
      selectedId: "c1",
    });
    render(<Inspector />);
    expect(screen.getByRole("heading", { name: "Capitolo uno" })).toBeInTheDocument();
    expect(screen.getByText("Anna parte.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    act(() => useTreeStore.getState().selectNode("c2"));
    expect(screen.getByText(/Nessun riassunto/)).toBeInTheDocument();
  });
});

describe("Inspector: beat", () => {
  it("saves the beat 1 s after the last edit, once", async () => {
    render(<Inspector />);
    await openScene("s1", { beatPrompt: "vecchio" });
    const beat = screen.getByLabelText("Beat");
    expect(beat).toHaveValue("vecchio");

    fireEvent.change(beat, { target: { value: "nuovo" } });
    await advance(BEAT_SAVE_DELAY_MS - 100);
    fireEvent.change(beat, { target: { value: "nuovo beat" } });
    expect(screen.getByText("Beat non ancora salvato")).toBeInTheDocument();
    await advance(BEAT_SAVE_DELAY_MS - 100);
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
    await advance(200);

    expect(ProjectService.UpdateNode).toHaveBeenCalledTimes(1);
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith({
      id: "s1",
      title: null,
      beatPrompt: "nuovo beat",
      status: null,
    });
    expect(screen.getByText("Beat salvato")).toBeInTheDocument();
    expect(beat).toHaveValue("nuovo beat");
    expect(useSceneStore.getState().node?.beatPrompt).toBe("nuovo beat");
  });

  it("flushes the beat on blur", async () => {
    render(<Inspector />);
    await openScene();
    const beat = screen.getByLabelText("Beat");
    fireEvent.change(beat, { target: { value: "subito" } });
    await act(async () => {
      fireEvent.blur(beat);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s1", beatPrompt: "subito" }),
    );
  });

  it("flushes the beat of the old scene before switching and never leaks it into the new one", async () => {
    render(<Inspector />);
    await openScene("s1");
    fireEvent.change(screen.getByLabelText("Beat"), { target: { value: "beat di s1" } });
    await openScene("s2");

    expect(ProjectService.UpdateNode).toHaveBeenCalledTimes(1);
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s1", beatPrompt: "beat di s1" }),
    );
    expect(screen.getByLabelText("Beat")).toHaveValue("");
    await advance(BEAT_SAVE_DELAY_MS * 3);
    expect(ProjectService.UpdateNode).toHaveBeenCalledTimes(1);
  });

  it("keeps the scene when the beat cannot be saved, and retries", async () => {
    render(<Inspector />);
    await openScene("s1");
    ProjectService.UpdateNode.mockRejectedValue(appError("internal"));
    fireEvent.change(screen.getByLabelText("Beat"), { target: { value: "x" } });
    await advance(BEAT_SAVE_DELAY_MS);
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent("Errore: Errore interno");

    // The scene does not change while text is unsaved.
    await openScene("s2");
    expect(useSceneStore.getState().sceneId).toBe("s1");

    ProjectService.UpdateNode.mockImplementation(async (i: { id: string }) =>
      node({ id: i.id, beatPrompt: "x" }),
    );
    await act(async () => {
      screen.getByRole("button", { name: "Riprova" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Beat salvato")).toBeInTheDocument();
  });

  it("flushes the beat together with the draft (project close, app flush)", async () => {
    render(<Inspector />);
    await openScene();
    fireEvent.change(screen.getByLabelText("Beat"), { target: { value: "b" } });
    await act(async () => {
      await useSceneStore.getState().flush();
    });
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith(
      expect.objectContaining({ beatPrompt: "b" }),
    );
  });
});

describe("Inspector: title and status", () => {
  it("renames the scene on blur and refuses an empty title", async () => {
    render(<Inspector />);
    await openScene();
    const title = screen.getByLabelText("Titolo della scena");
    fireEvent.change(title, { target: { value: "  " } });
    fireEvent.blur(title);
    expect(screen.getByText("Il titolo non può essere vuoto.")).toBeInTheDocument();
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();

    fireEvent.change(title, { target: { value: "Il ritorno" } });
    await act(async () => {
      fireEvent.blur(title);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith({
      id: "s1",
      title: "Il ritorno",
      beatPrompt: null,
      status: null,
    });
    expect(useSceneStore.getState().node?.title).toBe("Il ritorno");
  });

  it("changes the status straight away for the states that do not snapshot", async () => {
    render(<Inspector />);
    await openScene();
    const u = user();
    await u.click(screen.getByRole("combobox", { name: "Stato" }));
    await u.click(await screen.findByRole("option", { name: "In Revisione" }));
    await advance(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith({
      id: "s1",
      title: null,
      beatPrompt: null,
      status: "in_review",
    });
    expect(screen.getByRole("combobox", { name: "Stato" })).toHaveTextContent("In Revisione");
  });

  it("asks before approving, saves the draft first, then updates the scene and the revisions", async () => {
    render(<Inspector />);
    await openScene();
    const u = user();
    ProjectService.ListRevisions.mockClear();
    // Unsaved typing: the snapshot must contain it.
    useSceneStore.getState().setContent("testo nuovo", useSceneStore.getState().editorKey);

    await u.click(screen.getByRole("combobox", { name: "Stato" }));
    await u.click(await screen.findByRole("option", { name: "Approvata" }));
    const dialog = await screen.findByRole("dialog", { name: "Approvare la scena?" });
    expect(dialog).toHaveTextContent("versione immutabile");

    // Cancel: nothing happens.
    await u.click(within(dialog).getByRole("button", { name: "Annulla" }));
    await advance(500);
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    expect(await screen.findByRole("combobox", { name: "Stato" })).toHaveTextContent("Bozza");

    ProjectService.ListRevisions.mockResolvedValue([
      {
        id: "r1",
        sceneId: "s1",
        versionNum: 1,
        authorType: AuthorType.AuthorHuman,
        modelUsed: "",
        wordCount: 2,
        createdAt: "2026-11-28T10:00:00Z",
      },
    ]);
    // «Approvata» goes through ApproveScene (ADR 0016), never through UpdateNode.
    StudioService.ApproveScene.mockResolvedValueOnce({
      node: node({ id: "s1", status: SceneStatus.StatusApproved, activeRevisionId: "r1" }),
      revision: { id: "r1", sceneId: "s1", versionNum: 1, authorType: AuthorType.AuthorHuman },
      summaryJobId: "sj1",
    });
    StudioService.GetJob.mockResolvedValue({ jobId: "sj1", sceneId: "s1", status: "running" });
    await u.click(await screen.findByRole("combobox", { name: "Stato" }));
    await u.click(await screen.findByRole("option", { name: "Approvata" }));
    await u.click(
      within(await screen.findByRole("dialog", { name: "Approvare la scena?" })).getByRole(
        "button",
        { name: "Approva" },
      ),
    );
    await advance(0);

    expect(ProjectService.SaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ sceneId: "s1", contentMd: "testo nuovo" }),
    );
    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      StudioService.ApproveScene.mock.invocationCallOrder[0],
    );
    // The scene had no active revision yet: the caller saw none.
    expect(StudioService.ApproveScene).toHaveBeenCalledWith("s1", "");
    expect(ProjectService.UpdateNode).not.toHaveBeenCalledWith(
      expect.objectContaining({ status: "approved" }),
    );
    expect(await screen.findByRole("combobox", { name: "Stato" })).toHaveTextContent("Approvata");
    // The revision list was reloaded and shows the new version as active.
    expect(ProjectService.ListRevisions).toHaveBeenCalledWith("s1");
    expect(await screen.findByText("v1")).toBeInTheDocument();
    expect(screen.getByText("attiva")).toBeInTheDocument();
  });

  it("shows a status error and keeps the old status", async () => {
    render(<Inspector />);
    await openScene();
    const u = user();
    ProjectService.UpdateNode.mockRejectedValueOnce(appError("invalid_input"));
    await u.click(screen.getByRole("combobox", { name: "Stato" }));
    await u.click(await screen.findByRole("option", { name: "Da Rivedere" }));
    await advance(0);
    expect(screen.getByRole("alert")).toHaveTextContent("I dati inseriti non sono validi.");
    expect(screen.getByRole("combobox", { name: "Stato" })).toHaveTextContent("Bozza");
  });

  it("does not change the status when the draft cannot be saved", async () => {
    render(<Inspector />);
    await openScene();
    const u = user();
    useSceneStore.getState().setContent("altro testo", useSceneStore.getState().editorKey);
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await u.click(screen.getByRole("combobox", { name: "Stato" }));
    await u.click(await screen.findByRole("option", { name: "In Revisione" }));
    await advance(0);
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("lo stato non è stato cambiato");
    // The autosave timer must not be left running unnoticed.
    await advance(AUTOSAVE_DELAY_MS);
  });
});

describe("Inspector: Story Bible tags", () => {
  it("shows the linked entries and links a new one from the autocomplete", async () => {
    render(<Inspector />);
    await openScene("s1", {}, ["c1"]);
    const tags = screen.getByRole("region", { name: "Schede della Story Bible" });
    expect(within(tags).getByText("Anna")).toBeInTheDocument();

    const u = user();
    await u.click(within(tags).getByRole("combobox", { name: "Aggiungi scheda" }));
    // Already linked entries are not offered again.
    expect(screen.queryByRole("option", { name: "Anna" })).not.toBeInTheDocument();
    await u.click(await screen.findByRole("option", { name: "La torre" }));
    await advance(0);

    expect(ProjectService.LinkBible).toHaveBeenCalledWith("s1", "l1", true);
    expect(within(tags).getByText("La torre")).toBeInTheDocument();
    expect(useSceneStore.getState().bibleIds).toEqual(["c1", "l1"]);
  });

  it("unlinks an entry from its chip", async () => {
    render(<Inspector />);
    await openScene("s1", {}, ["c1", "l1"]);
    const u = user();
    await u.click(screen.getByRole("img", { name: "Rimuovi il tag Anna" }));
    await advance(0);
    expect(ProjectService.LinkBible).toHaveBeenCalledWith("s1", "c1", false);
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    expect(useSceneStore.getState().bibleIds).toEqual(["l1"]);
  });

  it("keeps the tag and shows the error when linking fails", async () => {
    render(<Inspector />);
    await openScene("s1", {}, ["c1"]);
    ProjectService.LinkBible.mockRejectedValueOnce(appError("not_found"));
    const u = user();
    await u.click(screen.getByRole("img", { name: "Rimuovi il tag Anna" }));
    await advance(0);
    expect(screen.getByRole("alert")).toHaveTextContent("non trovato");
    expect(screen.getByText("Anna")).toBeInTheDocument();
  });

  it("opens the entry in the Story Bible view when a chip is clicked", async () => {
    render(<Inspector />);
    await openScene("s1", {}, ["l1"]);
    const u = user();
    await u.click(screen.getByText("La torre"));
    await advance(0);
    expect(useUiStore.getState().view).toBe("bible");
    expect(useBibleStore.getState().target).toEqual({ id: "l1" });
  });

  it("names a tag whose entry is gone", async () => {
    render(<Inspector />);
    await openScene("s1", {}, ["zzz"]);
    expect(screen.getByText("Scheda eliminata")).toBeInTheDocument();
  });
});

describe("Inspector: revisions", () => {
  it("lists version, author, model and date; AI authors are labelled AI", async () => {
    ProjectService.ListRevisions.mockResolvedValue([
      {
        id: "r2",
        sceneId: "s1",
        versionNum: 2,
        authorType: AuthorType.AuthorWriterAI,
        modelUsed: "llama3",
        wordCount: 120,
        createdAt: "2026-11-28T10:00:00Z",
      },
      {
        id: "r1",
        sceneId: "s1",
        versionNum: 1,
        authorType: AuthorType.AuthorHuman,
        modelUsed: "",
        wordCount: 80,
        createdAt: "2026-11-27T10:00:00Z",
      },
    ]);
    render(<Inspector />);
    await openScene();
    await advance(0);
    const list = screen.getByRole("list", { name: "Revisioni della scena" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("v2");
    expect(items[0]).toHaveTextContent("AI");
    expect(items[0]).toHaveTextContent("llama3");
    expect(items[0]).toHaveTextContent("120 parole");
    expect(items[1]).toHaveTextContent("Umano");
  });

  it("says so when there are none, and shows a load error", async () => {
    render(<Inspector />);
    await openScene();
    await advance(0);
    expect(screen.getByText(/Nessuna versione salvata/)).toBeInTheDocument();

    ProjectService.ListRevisions.mockRejectedValueOnce(appError("internal"));
    await openScene("s2");
    await advance(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Errore interno");
  });

  it("reloads the list after «Salva versione»", async () => {
    render(<Inspector />);
    await openScene();
    await advance(0);
    ProjectService.ListRevisions.mockClear();
    ProjectService.SnapshotScene.mockResolvedValue({ versionNum: 1 });
    await act(async () => {
      await useSceneStore.getState().saveVersion();
    });
    await advance(0);
    expect(ProjectService.ListRevisions).toHaveBeenCalledTimes(1);
  });

  it("ignores a slow answer of the previous scene", async () => {
    let resolveOld: (v: unknown) => void = () => {};
    ProjectService.ListRevisions.mockReturnValueOnce(new Promise((r) => (resolveOld = r)));
    render(<Inspector />);
    await openScene("s1");
    ProjectService.ListRevisions.mockResolvedValueOnce([]);
    await openScene("s2");
    await advance(0);
    await act(async () => {
      resolveOld([
        {
          id: "old",
          sceneId: "s1",
          versionNum: 9,
          authorType: AuthorType.AuthorHuman,
          modelUsed: "",
          wordCount: 1,
          createdAt: "2026-11-27T10:00:00Z",
        },
      ]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByText("v9")).not.toBeInTheDocument();
  });
});
