import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppService, ProjectService, appError, emit, resetBackend } from "../test/backend";
import { EVENTS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { useTreeStore } from "../stores/treeStore";
import { useUiStore } from "../stores/uiStore";
import { App } from "./App";

const RECENT = [
  {
    path: "/p/romanzo.soniae",
    title: "Il romanzo",
    openedAt: "2026-11-20T10:00:00Z",
    exists: true,
  },
  {
    path: "/p/perso.soniae",
    title: "Progetto perso",
    openedAt: "2026-10-01T10:00:00Z",
    exists: false,
  },
];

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
  useUiStore.setState({ focusMode: false, navigatorOpen: true, inspectorOpen: true });
}

beforeEach(() => {
  resetBackend();
  resetStores();
  window.location.hash = "";
  ProjectService.ListRecentProjects.mockResolvedValue(RECENT);
});

describe("start screen", () => {
  it("lists recent projects with title, path and date", async () => {
    render(<App />);
    expect(await screen.findByText("Il romanzo")).toBeInTheDocument();
    expect(screen.getByText("/p/romanzo.soniae")).toBeInTheDocument();
    expect(screen.getByText(/20 novembre 2026/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Nuovo progetto" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apri progetto" })).toBeInTheDocument();
  });

  it("flags a missing file, blocks it and lets the user remove it", async () => {
    render(<App />);
    expect(await screen.findByText(/File non trovato/)).toBeInTheDocument();
    expect(screen.getByText("Progetto perso").closest('[role="button"]')).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await userEvent.click(screen.getByRole("button", { name: /Rimuovi «Progetto perso»/ }));
    expect(ProjectService.RemoveRecentProject).toHaveBeenCalledWith("/p/perso.soniae");
    await waitFor(() => expect(screen.queryByText("Progetto perso")).not.toBeInTheDocument());
  });

  it("shows a hint when there are no recent projects", async () => {
    ProjectService.ListRecentProjects.mockResolvedValue(null);
    render(<App />);
    expect(await screen.findByText("Nessun progetto recente.")).toBeInTheDocument();
  });

  it("opens a recent project on click and shows the three-panel studio", async () => {
    ProjectService.OpenProject.mockResolvedValue({ title: "Il romanzo" });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Il romanzo/ }));

    expect(ProjectService.OpenProject).toHaveBeenCalledWith("/p/romanzo.soniae");
    expect(
      await screen.findByRole("heading", { name: "Progetto: romanzo.soniae", level: 1 }),
    ).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Navigator" })).toBeInTheDocument();
    expect(screen.getByRole("main", { name: "Editor" })).toBeInTheDocument();
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
    await waitFor(() => expect(ProjectService.GetTree).toHaveBeenCalled());
  });

  it("«Apri progetto» uses the native dialog; a canceled dialog does nothing", async () => {
    ProjectService.ChooseProjectToOpen.mockResolvedValueOnce("");
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Apri progetto" }));
    expect(ProjectService.OpenProject).not.toHaveBeenCalled();

    ProjectService.ChooseProjectToOpen.mockResolvedValueOnce("/p/altro.soniae");
    ProjectService.OpenProject.mockResolvedValue({ title: "Altro" });
    await userEvent.click(screen.getByRole("button", { name: "Apri progetto" }));
    expect(
      await screen.findByRole("heading", { name: "Progetto: altro.soniae", level: 1 }),
    ).toBeInTheDocument();
  });

  it("«Nuovo progetto»: native dialog, then a dialog for the title, then CreateProject", async () => {
    ProjectService.ChooseProjectToCreate.mockResolvedValue("/p/Nuovo.soniae");
    ProjectService.CreateProject.mockResolvedValue({ title: "Titolo scelto" });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Nuovo progetto" }));

    const dialog = await screen.findByRole("dialog", { name: "Nuovo progetto" });
    const field = within(dialog).getByLabelText("Titolo del progetto");
    expect(field).toHaveValue("Nuovo");
    await userEvent.clear(field);
    expect(within(dialog).getByRole("button", { name: "Crea" })).toBeDisabled();
    await userEvent.type(field, "Titolo scelto");
    await userEvent.click(within(dialog).getByRole("button", { name: "Crea" }));

    expect(ProjectService.CreateProject).toHaveBeenCalledWith("/p/Nuovo.soniae", "Titolo scelto");
    expect(
      await screen.findByRole("heading", { name: "Progetto: Nuovo.soniae", level: 1 }),
    ).toBeInTheDocument();
  });

  it("«Annulla» on the title dialog creates nothing", async () => {
    ProjectService.ChooseProjectToCreate.mockResolvedValue("/p/Nuovo.soniae");
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: "Nuovo progetto" }));
    await userEvent.click(await screen.findByRole("button", { name: "Annulla" }));
    expect(ProjectService.CreateProject).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it.each([
    ["project_locked", /già aperto/],
    ["newer_schema", /versione più recente/],
    ["not_found", /non trovato/],
  ])("shows an Italian message for %s", async (code, pattern) => {
    ProjectService.OpenProject.mockRejectedValue(appError(code));
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Il romanzo/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(pattern);
    // Still on the start screen, with the list refreshed.
    expect(screen.getByRole("button", { name: "Nuovo progetto" })).toBeInTheDocument();
  });

  it("goes back to the start screen when the project is closed", async () => {
    ProjectService.OpenProject.mockResolvedValue({ title: "Il romanzo" });
    render(<App />);
    await userEvent.click(await screen.findByRole("button", { name: /Il romanzo/ }));
    await screen.findByRole("heading", { name: "Progetto: romanzo.soniae", level: 1 });

    emit(EVENTS.projectChanged, { open: false, path: "", title: "" });
    expect(await screen.findByRole("button", { name: "Nuovo progetto" })).toBeInTheDocument();
    expect(useTreeStore.getState().tree).toEqual([]);
  });
});

describe("studio", () => {
  async function openStudio() {
    ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/aperto.soniae", title: "Aperto" });
    render(<App />);
    await screen.findByRole("heading", { name: "Progetto: aperto.soniae", level: 1 });
  }

  it("opens the Model Matrix window and reports failures", async () => {
    await openStudio();
    await userEvent.click(screen.getByRole("button", { name: "Model Matrix" }));
    expect(AppService.OpenModelMatrix).toHaveBeenCalled();

    AppService.OpenModelMatrix.mockRejectedValueOnce(appError("internal"));
    await userEvent.click(screen.getByRole("button", { name: "Model Matrix" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Errore interno/);
  });

  it("shows the project file name and its title, with the status bar at the bottom", async () => {
    await openStudio();
    expect(screen.getByText("Aperto")).toBeInTheDocument();
    const bar = screen.getByRole("contentinfo", { name: "Barra di stato" });
    expect(bar).toHaveTextContent("Libro: 0 parole");
    expect(bar).toHaveTextContent("Writer: non configurato");
  });

  it("shows Export disabled with its milestone, Diff v1/v2 disabled without a scene; Write + Review lives in the beat bar", async () => {
    await openStudio();
    const header = screen.getByRole("banner");
    const exportBtn = within(header).getByRole("button", { name: "Export" });
    expect(exportBtn).toBeDisabled();
    await userEvent.hover(exportBtn.parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Disponibile con M9");
    await userEvent.unhover(exportBtn.parentElement as HTMLElement);

    const diffBtn = within(header).getByRole("button", { name: "Diff v1/v2" });
    expect(diffBtn).toBeDisabled();
    await userEvent.hover(diffBtn.parentElement as HTMLElement);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Apri una scena con almeno due versioni",
    );
    await userEvent.unhover(diffBtn.parentElement as HTMLElement);
    // No duplicate: «Write + Review» is only in the beat bar of the open scene.
    expect(within(header).queryByRole("button", { name: "Write + Review" })).toBeNull();
  });

  it("focus mode is available only with an open scene; the panels can be collapsed", async () => {
    await openStudio();
    expect(screen.getByRole("button", { name: "Focus" })).toBeDisabled();
    // A scene is open (its text is not loaded: no editor is needed here).
    act(() => useSceneStore.setState({ sceneId: "s1" }));
    await userEvent.click(screen.getByRole("button", { name: "Focus" }));
    expect(screen.queryByRole("navigation", { name: "Navigator" })).not.toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Inspector" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("navigation", { name: "Navigator" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Nascondi Inspector" }));
    expect(screen.queryByRole("complementary", { name: "Inspector" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mostra Inspector" }));
    expect(screen.getByRole("complementary", { name: "Inspector" })).toBeInTheDocument();
  });
});

describe("routing", () => {
  it("renders the Model Matrix placeholder at #/matrix, without touching projects", async () => {
    window.location.hash = "#/matrix";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Model Matrix" })).toBeInTheDocument();
    expect(ProjectService.GetProjectMeta).not.toHaveBeenCalled();
  });
});
