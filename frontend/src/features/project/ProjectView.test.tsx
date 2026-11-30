import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProjectMeta } from "../../lib/backend";
import { ProjectService, appError, resetBackend, settings } from "../../test/backend";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { useProjectStore } from "../../stores/projectStore";
import { ProjectView } from "./ProjectView";

const META: ProjectMeta = {
  id: "p1",
  title: "Il romanzo",
  genre: "Noir",
  logline: "Una storia.",
  tone: "Asciutto",
  pov: "Terza persona limitata",
  tense: "Gerundio storico",
  styleGuide: "Frasi brevi.",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-02T10:00:00Z",
};

beforeEach(() => {
  resetBackend();
  useProjectMetaStore.getState().reset();
  useProjectStore.setState({ project: { path: "/p/a.soniae", title: META.title } });
  ProjectService.GetProjectMeta.mockResolvedValue(META);
  ProjectService.UpdateProjectMeta.mockImplementation(async (m: ProjectMeta) => ({ ...m }));
  ProjectService.UpdateProjectSettings.mockImplementation(async (s: unknown) => s);
});

async function renderView() {
  render(<ProjectView />);
  return {
    meta: await screen.findByRole("form", { name: "Progetto" }),
    pipeline: await screen.findByRole("form", { name: "Impostazioni pipeline" }),
  };
}

describe("ProjectView metadata", () => {
  it("shows the stored values; an unknown tense is shown as Altro with its text", async () => {
    const { meta } = await renderView();
    expect(within(meta).getByLabelText(/Titolo/)).toHaveValue("Il romanzo");
    expect(within(meta).getByLabelText("Genere")).toHaveValue("Noir");
    expect(within(meta).getByLabelText("Tono di voce")).toHaveValue("Asciutto");
    expect(within(meta).getByRole("combobox", { name: "Punto di vista" })).toHaveTextContent(
      "Terza persona limitata",
    );
    expect(within(meta).getByRole("combobox", { name: "Tempo verbale" })).toHaveTextContent(
      "Altro",
    );
    expect(within(meta).getByLabelText("Tempo verbale (testo libero)")).toHaveValue(
      "Gerundio storico",
    );
    expect(within(meta).getByRole("button", { name: "Salva progetto" })).toBeDisabled();
  });

  it("saves explicitly with the full meta, and the top bar title follows", async () => {
    const user = userEvent.setup();
    const { meta } = await renderView();
    const title = within(meta).getByLabelText(/Titolo/);
    await user.clear(title);
    await user.type(title, "  Nuovo titolo ");
    await user.click(within(meta).getByRole("combobox", { name: "Punto di vista" }));
    await user.click(await screen.findByRole("option", { name: "Prima persona" }));
    await user.click(within(meta).getByRole("combobox", { name: "Tempo verbale" }));
    await user.click(await screen.findByRole("option", { name: "Passato remoto" }));
    expect(within(meta).getByText("Modifiche non salvate")).toBeInTheDocument();
    expect(ProjectService.UpdateProjectMeta).not.toHaveBeenCalled();

    await user.click(within(meta).getByRole("button", { name: "Salva progetto" }));
    expect(ProjectService.UpdateProjectMeta).toHaveBeenCalledWith({
      ...META,
      title: "Nuovo titolo",
      pov: "Prima persona",
      tense: "Passato remoto",
    });
    expect(await within(meta).findByText("Progetto salvato.")).toBeInTheDocument();
    expect(useProjectStore.getState().project?.title).toBe("Nuovo titolo");
    expect(within(meta).getByRole("button", { name: "Salva progetto" })).toBeDisabled();
  });

  it("stores the free text of Altro for the point of view", async () => {
    const user = userEvent.setup();
    const { meta } = await renderView();
    await user.click(within(meta).getByRole("combobox", { name: "Punto di vista" }));
    await user.click(await screen.findByRole("option", { name: "Altro" }));
    // Empty free text is refused.
    await user.click(within(meta).getByRole("button", { name: "Salva progetto" }));
    expect(await within(meta).findByRole("alert")).toHaveTextContent("Indica il punto di vista.");
    expect(ProjectService.UpdateProjectMeta).not.toHaveBeenCalled();

    await user.type(within(meta).getByLabelText("Punto di vista (testo libero)"), "Coro di voci");
    await user.click(within(meta).getByRole("button", { name: "Salva progetto" }));
    expect(ProjectService.UpdateProjectMeta).toHaveBeenCalledWith(
      expect.objectContaining({ pov: "Coro di voci" }),
    );
  });

  it("refuses an empty title without calling the backend", async () => {
    const user = userEvent.setup();
    const { meta } = await renderView();
    await user.clear(within(meta).getByLabelText(/Titolo/));
    await user.click(within(meta).getByRole("button", { name: "Salva progetto" }));
    expect(await within(meta).findByRole("alert")).toHaveTextContent("Il titolo è obbligatorio.");
    expect(ProjectService.UpdateProjectMeta).not.toHaveBeenCalled();
  });

  it("shows the backend error and keeps what was typed", async () => {
    const user = userEvent.setup();
    const { meta } = await renderView();
    await user.type(within(meta).getByLabelText("Genere"), " storico");
    ProjectService.UpdateProjectMeta.mockRejectedValueOnce(appError("invalid_input"));
    await user.click(within(meta).getByRole("button", { name: "Salva progetto" }));
    expect(await within(meta).findByRole("alert")).toHaveTextContent(
      "I dati inseriti non sono validi.",
    );
    expect(within(meta).getByLabelText("Genere")).toHaveValue("Noir storico");
    expect(useProjectStore.getState().project?.title).toBe("Il romanzo");
  });

  it("shows a load error with a retry", async () => {
    const user = userEvent.setup();
    ProjectService.GetProjectMeta.mockRejectedValueOnce(appError("internal"));
    render(<ProjectView />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Errore interno");
    await user.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByRole("form", { name: "Progetto" })).toBeInTheDocument();
  });
});

describe("ProjectView pipeline settings", () => {
  it("shows the settings and the note on how the Reviewer uses them", async () => {
    ProjectService.GetProjectSettings.mockResolvedValue(
      settings({ reviewCriteria: [{ name: "Ritmo", weight: 2 }] }),
    );
    const { pipeline } = await renderView();
    expect(within(pipeline).getByLabelText("Paragrafi di contesto")).toHaveValue(3);
    expect(within(pipeline).getByLabelText("Soglia di Auto-Refine")).toHaveValue(7);
    expect(within(pipeline).getByLabelText("Cicli massimi di Auto-Refine")).toHaveValue(2);
    expect(within(pipeline).getByLabelText("Nome del criterio")).toHaveValue("Ritmo");
    expect(pipeline).toHaveTextContent("rubrica del Revisore");
  });

  it("treats null criteria as an empty list", async () => {
    ProjectService.GetProjectSettings.mockResolvedValue(settings({ reviewCriteria: null }));
    const { pipeline } = await renderView();
    expect(within(pipeline).getByText(/Nessun criterio/)).toBeInTheDocument();
  });

  it("explains the context limit: at most N paragraphs, within ~800 tokens", async () => {
    const user = userEvent.setup();
    const { pipeline } = await renderView();
    expect(pipeline).toHaveTextContent(
      "Al massimo 3 paragrafi finali della scena precedente, entro ~800 token.",
    );
    const paragraphs = within(pipeline).getByLabelText("Paragrafi di contesto");
    await user.clear(paragraphs);
    expect(pipeline).toHaveTextContent("Al massimo N paragrafi finali");
    await user.type(paragraphs, "5");
    expect(pipeline).toHaveTextContent("Al massimo 5 paragrafi finali");
  });

  it("validates ranges and criteria before saving", async () => {
    const user = userEvent.setup();
    const { pipeline } = await renderView();
    const paragraphs = within(pipeline).getByLabelText("Paragrafi di contesto");
    await user.clear(paragraphs);
    await user.type(paragraphs, "51");
    const threshold = within(pipeline).getByLabelText("Soglia di Auto-Refine");
    await user.clear(threshold);
    await user.type(threshold, "11");
    const loops = within(pipeline).getByLabelText("Cicli massimi di Auto-Refine");
    await user.clear(loops);
    await user.type(loops, "4");
    await user.click(within(pipeline).getByRole("button", { name: "Aggiungi criterio" }));
    await user.click(within(pipeline).getByRole("button", { name: "Salva impostazioni" }));

    const alert = await within(pipeline).findByRole("alert");
    expect(alert).toHaveTextContent("tra 0 e 50");
    expect(alert).toHaveTextContent("La soglia deve essere un numero tra 0 e 10.");
    expect(alert).toHaveTextContent("tra 0 e 3");
    expect(alert).toHaveTextContent("Criterio 1: il nome è obbligatorio.");
    expect(ProjectService.UpdateProjectSettings).not.toHaveBeenCalled();
  });

  it("adds and removes weighted criteria and saves the settings", async () => {
    const user = userEvent.setup();
    ProjectService.GetProjectSettings.mockResolvedValue(
      settings({ reviewCriteria: [{ name: "Ritmo", weight: 2 }] }),
    );
    const { pipeline } = await renderView();
    await user.click(within(pipeline).getByRole("button", { name: "Aggiungi criterio" }));
    const second = within(pipeline).getByRole("group", { name: "Criterio 2" });
    await user.type(within(second).getByLabelText("Nome del criterio"), "Dialoghi");
    await user.clear(within(second).getByLabelText("Peso"));
    await user.type(within(second).getByLabelText("Peso"), "1.5");
    await user.click(within(pipeline).getByRole("button", { name: "Rimuovi criterio 1" }));

    const loops = within(pipeline).getByLabelText("Cicli massimi di Auto-Refine");
    await user.clear(loops);
    await user.type(loops, "3");
    await user.click(within(pipeline).getByRole("button", { name: "Salva impostazioni" }));

    expect(ProjectService.UpdateProjectSettings).toHaveBeenCalledWith({
      contextParagraphs: 3,
      refineThreshold: 7,
      refineMaxLoops: 3,
      reviewCriteria: [{ name: "Dialoghi", weight: 1.5 }],
    });
    expect(await within(pipeline).findByText("Impostazioni salvate.")).toBeInTheDocument();
  });

  it("shows the backend validation error", async () => {
    const user = userEvent.setup();
    const { pipeline } = await renderView();
    const loops = within(pipeline).getByLabelText("Cicli massimi di Auto-Refine");
    await user.clear(loops);
    await user.type(loops, "1");
    ProjectService.UpdateProjectSettings.mockRejectedValueOnce(appError("invalid_input"));
    await user.click(within(pipeline).getByRole("button", { name: "Salva impostazioni" }));
    expect(await within(pipeline).findByRole("alert")).toHaveTextContent(
      "I dati inseriti non sono validi.",
    );
  });
});
