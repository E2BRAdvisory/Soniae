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

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthorType, PipelineMode, type RevisionSummary } from "../../lib/backend";
import {
  ProjectService,
  StudioService,
  appError,
  draft,
  resetBackend,
  scene,
} from "../../test/backend";
import { TopBar } from "../../app/TopBar";
import { usePipelineStore, type SceneJob } from "../../stores/pipelineStore";
import { useProjectStore } from "../../stores/projectStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { RevisionDialogs } from "./RevisionDialogs";
import { RevisionList } from "./RevisionList";

const TEXTS: Record<string, string> = {
  r1: "Uno.\n\nPrimo due.\n\nTre.",
  r2: "Uno.\n\nSecondo due.\n\nTre.",
  r3: "Uno.\n\nSecondo due.\n\nTre.\n\nQuattro.",
};

function rev(id: string, versionNum: number, over: Partial<RevisionSummary> = {}): RevisionSummary {
  return {
    id,
    sceneId: "s1",
    versionNum,
    authorType: AuthorType.AuthorHuman,
    modelUsed: "",
    wordCount: 10 * versionNum,
    createdAt: "2026-11-28T10:00:00Z",
    score: null,
    ...over,
  };
}

const ITEMS = [
  rev("r3", 3, { authorType: AuthorType.AuthorRefineAI, modelUsed: "gemma3", score: 8 }),
  rev("r2", 2, { authorType: AuthorType.AuthorWriterAI, modelUsed: "llama3", score: 4.5 }),
  rev("r1", 1),
];

async function openScene(activeRevisionId: string | null = "r1") {
  const s = scene("s1", TEXTS.r1, 3);
  ProjectService.GetScene.mockResolvedValueOnce({
    ...s,
    node: { ...s.node, activeRevisionId },
  });
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
  act(() => useRevisionsStore.setState({ sceneId: "s1", status: "ready", items: ITEMS }));
}

function Page() {
  return (
    <>
      <TopBar />
      <RevisionList />
      <RevisionDialogs />
    </>
  );
}

beforeEach(() => {
  resetBackend();
  usePipelineStore.getState().reset();
  useSceneStore.getState().reset();
  useRevisionsStore.getState().reset();
  useProjectStore.setState({ project: { path: "/p/a.soniae", title: "A" } });
  ProjectService.GetRevision.mockImplementation(async (id: string) => ({
    id,
    sceneId: "s1",
    versionNum: 1,
    contentMd: TEXTS[id],
    modelUsed: "",
  }));
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
  StudioService.RestoreRevision.mockImplementation(async (sceneId: string, revisionId: string) => ({
    revision: { id: "r9" },
    draft: draft(sceneId, TEXTS[revisionId], 7),
  }));
});

describe("RevisionList: history", () => {
  it("tells Umano, Writer AI and Refine AI apart, with model, words and the Reviewer score", async () => {
    await openScene();
    render(<RevisionList />);
    const rows = within(screen.getByRole("list", { name: "Revisioni della scena" })).getAllByRole(
      "listitem",
    );
    expect(rows[0]).toHaveTextContent("Refine AI");
    expect(rows[0]).toHaveTextContent("gemma3");
    expect(rows[0]).toHaveTextContent("30 parole");
    expect(rows[0]).toHaveTextContent("8/10");
    expect(rows[1]).toHaveTextContent("Writer AI");
    expect(rows[1]).toHaveTextContent("4,5/10");
    expect(rows[2]).toHaveTextContent("Umano");
    expect(rows[2]).toHaveTextContent("attiva");
    expect(rows[2]).not.toHaveTextContent("/10");
  });

  it("colors the score against the pass mark", async () => {
    await openScene();
    render(<RevisionList />);
    const good = screen.getByTitle("Voto del Revisore: 8 su 10");
    const bad = screen.getByTitle("Voto del Revisore: 4,5 su 10");
    expect(good.className).toMatch(/colorSuccess/);
    expect(bad.className).toMatch(/colorError/);
  });

  it("a click on a row opens the preview with the text of that revision", async () => {
    await openScene();
    const u = userEvent.setup();
    render(<Page />);
    await u.click(screen.getByRole("button", { name: "Anteprima della versione 2" }));
    const dialog = await screen.findByRole("dialog", { name: /Versione v2 · Writer AI/ });
    expect(await within(dialog).findByText("Secondo due.")).toBeInTheDocument();
    expect(ProjectService.GetRevision).toHaveBeenCalledWith("r2");

    await u.click(within(dialog).getByRole("button", { name: "Chiudi" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows the reading error in the preview", async () => {
    await openScene();
    ProjectService.GetRevision.mockRejectedValue(appError("not_found"));
    const u = userEvent.setup();
    render(<Page />);
    await u.click(screen.getByRole("button", { name: "Anteprima della versione 2" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Elemento non trovato/);
  });

  it("«Confronta con l'attiva» opens the read-only diff, older text against the active one", async () => {
    await openScene("r1");
    const u = userEvent.setup();
    render(<Page />);
    await u.click(screen.getByRole("button", { name: "Confronta la versione 2 con l'attiva" }));
    const dialog = await screen.findByRole("dialog", { name: "Confronto tra versioni" });
    await within(dialog).findByRole("group", { name: "Modifica 1 di 1: modificato" });
    expect(within(dialog).queryByRole("button", { name: /Accetta|Rifiuta/ })).toBeNull();
    // From v2 (base) to the active v1.
    expect(
      within(dialog).getByRole("combobox", { name: "Versione di partenza" }),
    ).toHaveTextContent(/v2 · Writer AI/);
    expect(
      within(dialog).getByRole("combobox", { name: "Versione da confrontare" }),
    ).toHaveTextContent(/v1 · Umano/);
  });

  it("the active row has no compare nor restore", async () => {
    await openScene("r1");
    render(<RevisionList />);
    expect(screen.queryByRole("button", { name: /versione 1 con l'attiva/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ripristina la versione 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ripristina la versione 2" })).toBeEnabled();
  });
});

describe("RevisionList: restore", () => {
  async function askRestore(u: ReturnType<typeof userEvent.setup>, n = 2) {
    await u.click(screen.getByRole("button", { name: `Ripristina la versione ${n}` }));
    const dialog = await screen.findByRole("dialog", { name: `Ripristinare la versione ${n}?` });
    return dialog;
  }

  it("confirms, saves the draft first, restores against the active revision and applies the draft", async () => {
    await openScene("r1");
    const key = useSceneStore.getState().editorKey;
    useSceneStore.getState().setBaseline(TEXTS.r1, key);
    useSceneStore.getState().setContent("Testo non ancora salvato", key);
    const u = userEvent.setup();
    render(<RevisionList />);

    const dialog = await askRestore(u);
    expect(StudioService.RestoreRevision).not.toHaveBeenCalled();
    await u.click(within(dialog).getByRole("button", { name: "Ripristina" }));

    await waitFor(() => expect(StudioService.RestoreRevision).toHaveBeenCalledTimes(1));
    expect(StudioService.RestoreRevision).toHaveBeenCalledWith("s1", "r2", "r1");
    // The pending text was stored before the restore.
    expect(ProjectService.SaveDraft).toHaveBeenCalled();
    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      StudioService.RestoreRevision.mock.invocationCallOrder[0],
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const s = useSceneStore.getState();
    expect(s.loadedContent).toBe(TEXTS.r2);
    expect(s.node?.activeRevisionId).toBe("r9");
    expect(s.notice).toMatchObject({ kind: "success", text: expect.stringContaining("v2") });
    // The Inspector reloads the list on this counter.
    expect(s.revisionsVersion).toBeGreaterThan(0);
  });

  it("does not restore when the draft cannot be saved", async () => {
    await openScene("r1");
    const key = useSceneStore.getState().editorKey;
    useSceneStore.getState().setBaseline(TEXTS.r1, key);
    useSceneStore.getState().setContent("Testo non salvabile", key);
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    const u = userEvent.setup();
    render(<RevisionList />);
    const dialog = await askRestore(u);
    await u.click(within(dialog).getByRole("button", { name: "Ripristina" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/non è stato salvato/);
    expect(StudioService.RestoreRevision).not.toHaveBeenCalled();
  });

  it("stale_base reloads the scene and says so", async () => {
    await openScene("r1");
    StudioService.RestoreRevision.mockRejectedValueOnce(appError("stale_base"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "Bozza di un altro", 8));
    const u = userEvent.setup();
    render(<RevisionList />);
    const dialog = await askRestore(u);
    await u.click(within(dialog).getByRole("button", { name: "Ripristina" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/La bozza è cambiata/);
    await waitFor(() => expect(useSceneStore.getState().loadedContent).toBe("Bozza di un altro"));
  });

  it("scene_busy and other errors are shown in Italian and the dialog stays open", async () => {
    await openScene("r1");
    const u = userEvent.setup();
    render(<RevisionList />);
    StudioService.RestoreRevision.mockRejectedValueOnce(appError("scene_busy"));
    let dialog = await askRestore(u);
    await u.click(within(dialog).getByRole("button", { name: "Ripristina" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/generazione in corso/);

    StudioService.RestoreRevision.mockRejectedValueOnce(appError("not_found"));
    await u.click(within(dialog).getByRole("button", { name: "Ripristina" }));
    await waitFor(() =>
      expect(within(dialog).getByRole("alert")).toHaveTextContent(/Elemento non trovato/),
    );
    dialog = screen.getByRole("dialog");
    await u.click(within(dialog).getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("is disabled while the scene is locked or has a job", async () => {
    await openScene("r1");
    render(<RevisionList />);
    expect(screen.getByRole("button", { name: "Ripristina la versione 2" })).toBeEnabled();

    // A running job, then a proposal waiting for the author's decision (the pipeline locks the draft).
    for (const status of ["running", "completed"] as const) {
      act(() =>
        usePipelineStore.setState({
          byScene: { s1: { status, mode: PipelineMode.ModeWriter } as SceneJob },
        }),
      );
      expect(screen.getByRole("button", { name: "Ripristina la versione 2" })).toBeDisabled();
      expect(screen.getByText(/Il ripristino è disponibile quando/)).toBeInTheDocument();
    }
    expect(useSceneStore.getState().locked).toBe(true);

    act(() => usePipelineStore.setState({ byScene: {} }));
    expect(screen.getByRole("button", { name: "Ripristina la versione 2" })).toBeEnabled();
  });
});

describe("TopBar: Diff v1/v2", () => {
  it("is enabled with two or more revisions and compares the previous with the latest", async () => {
    await openScene("r3");
    const u = userEvent.setup();
    render(<Page />);
    const btn = screen.getByRole("button", { name: "Diff v1/v2" });
    expect(btn).toBeEnabled();
    await u.click(btn);

    const dialog = await screen.findByRole("dialog", { name: "Confronto tra versioni" });
    expect(
      within(dialog).getByRole("combobox", { name: "Versione di partenza" }),
    ).toHaveTextContent(/v2 · Writer AI/);
    expect(
      within(dialog).getByRole("combobox", { name: "Versione da confrontare" }),
    ).toHaveTextContent(/v3 · Refine AI/);
    await within(dialog).findByRole("group", { name: "Modifica 1 di 1: aggiunto" });
    expect(ProjectService.GetRevision).toHaveBeenCalledWith("r2");
    expect(ProjectService.GetRevision).toHaveBeenCalledWith("r3");
  });

  it("lets the author pick other revisions in the two selects", async () => {
    await openScene("r3");
    const u = userEvent.setup();
    render(<Page />);
    await u.click(screen.getByRole("button", { name: "Diff v1/v2" }));
    const dialog = await screen.findByRole("dialog", { name: "Confronto tra versioni" });
    await within(dialog).findByRole("group", { name: /^Modifica 1 di 1/ });

    await u.click(within(dialog).getByRole("combobox", { name: "Versione di partenza" }));
    await u.click(await screen.findByRole("option", { name: /v1 · Umano/ }));
    await within(dialog).findByRole("group", { name: "Modifica 1 di 2: modificato" });
    expect(useRevisionsStore.getState().dialog).toEqual({
      kind: "compare",
      baseId: "r1",
      otherId: "r3",
    });
  });

  it("is disabled with a single revision or without a scene", async () => {
    render(<Page />);
    expect(screen.getByRole("button", { name: "Diff v1/v2" })).toBeDisabled();
    await openScene("r1");
    act(() => useRevisionsStore.setState({ items: [rev("r1", 1)] }));
    expect(screen.getByRole("button", { name: "Diff v1/v2" })).toBeDisabled();
  });

  it("does not offer revisions of another scene", async () => {
    await openScene("r3");
    render(<Page />);
    expect(screen.getByRole("button", { name: "Diff v1/v2" })).toBeEnabled();
    act(() => useRevisionsStore.setState({ sceneId: "altra" }));
    expect(screen.getByRole("button", { name: "Diff v1/v2" })).toBeDisabled();
  });
});
