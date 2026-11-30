import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BibleCategory } from "../../lib/backend";
import { ProjectService, appError, bibleEntry, resetBackend } from "../../test/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { useSceneStore } from "../../stores/sceneStore";
import { BibleView } from "./BibleView";

const ANNA = bibleEntry({
  id: "c1",
  category: BibleCategory.BibleCharacter,
  name: "Anna",
  summary: "La protagonista",
  details: {
    narrativeRole: "protagonista",
    mood: { a: 1 },
    relations: [{ targetId: "c2", kind: "family", note: "sorella", since: 1990 }],
  },
});
const MARCO = bibleEntry({ id: "c2", category: BibleCategory.BibleCharacter, name: "Marco" });
const TORRE = bibleEntry({
  id: "l1",
  category: BibleCategory.BibleLocation,
  name: "La torre",
  details: { description: "Alta" },
});

beforeEach(() => {
  resetBackend();
  useBibleStore.getState().reset();
  useSceneStore.getState().reset();
  ProjectService.ListBible.mockResolvedValue([MARCO, TORRE, ANNA]);
});

/** A list entry by name (the secondary text, when any, is part of the button). */
const entryBtn = (name: string) => screen.getByRole("button", { name: new RegExp("^" + name) });

async function renderView() {
  render(<BibleView />);
  await act();
}
async function act() {
  await useBibleStore.getState().load();
}

describe("BibleView", () => {
  it("groups entries by category, sorted by name, and filters locally by name", async () => {
    const user = userEvent.setup();
    await renderView();
    const personaggi = screen.getByRole("region", { name: "Personaggi" });
    const names = within(personaggi)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(names[0]).toMatch(/^Nuovo/);
    expect(names[1]).toMatch(/^Anna/);
    expect(names[2]).toMatch(/^Marco/);
    expect(
      within(screen.getByRole("region", { name: "Luoghi" })).getByText("La torre"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Cronologia" })).getByText("Nessuna scheda."),
    ).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Cerca per nome" }), "MARC");
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    expect(screen.getByText("Marco")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Luoghi" })).getByText("Nessun risultato."),
    ).toBeInTheDocument();
  });

  it("saves an edit keeping unknown keys and the unknown keys of relations", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(entryBtn("Anna"));
    const form = await screen.findByRole("form", { name: "Scheda «Anna»" });
    const save = within(form).getByRole("button", { name: "Salva scheda" });
    expect(save).toBeDisabled();

    await user.type(within(form).getByLabelText("Psicologia"), "ansiosa");
    expect(within(form).getByText("Modifiche non salvate")).toBeInTheDocument();
    ProjectService.SaveBibleEntry.mockImplementation(async (i: Record<string, unknown>) => ({
      ...i,
      updatedAt: "x",
    }));
    await user.click(save);

    expect(ProjectService.SaveBibleEntry).toHaveBeenCalledWith({
      id: "c1",
      category: "character",
      name: "Anna",
      summary: "La protagonista",
      details: {
        mood: { a: 1 },
        narrativeRole: "protagonista",
        psychology: "ansiosa",
        relations: [{ targetId: "c2", kind: "family", note: "sorella", since: 1990 }],
      },
    });
    expect(await within(form).findByText("Scheda salvata.")).toBeInTheDocument();
    expect(useBibleStore.getState().dirty).toBe(false);
  });

  it("creates a character with a relation chosen among the existing characters", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(screen.getByRole("button", { name: "Nuovo personaggio" }));
    const form = await screen.findByRole("form", { name: "Nuovo personaggio" });

    // The name is required.
    await user.click(within(form).getByRole("button", { name: "Crea scheda" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("Il nome è obbligatorio.");
    expect(ProjectService.SaveBibleEntry).not.toHaveBeenCalled();

    await user.type(within(form).getByLabelText(/Nome/), "Luca");
    await user.click(within(form).getByRole("button", { name: "Aggiungi relazione" }));
    // Incomplete relation: the target must be chosen.
    await user.click(within(form).getByRole("button", { name: "Crea scheda" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent("scegli il personaggio");

    await user.click(within(form).getByRole("combobox", { name: "Personaggio collegato" }));
    // Only characters can be chosen, not places.
    expect(screen.queryByRole("option", { name: "La torre" })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: "Marco" }));
    await user.click(within(form).getByRole("combobox", { name: "Tipo" }));
    await user.click(await screen.findByRole("option", { name: "Rivalità" }));
    await user.type(within(form).getByLabelText("Nota"), "dai tempi della scuola");

    ProjectService.SaveBibleEntry.mockImplementation(async (i: Record<string, unknown>) => ({
      ...i,
      id: "new1",
      updatedAt: "x",
    }));
    await user.click(within(form).getByRole("button", { name: "Crea scheda" }));

    expect(ProjectService.SaveBibleEntry).toHaveBeenCalledWith({
      id: "",
      category: "character",
      name: "Luca",
      summary: "",
      details: { relations: [{ targetId: "c2", kind: "rivalry", note: "dai tempi della scuola" }] },
    });
    // The new entry is listed and open.
    expect(await screen.findByRole("form", { name: "Scheda «Luca»" })).toBeInTheDocument();
    expect(useBibleStore.getState().entries.map((e) => e.name)).toContain("Luca");
  });

  it("shows the inverse relations read-only", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(entryBtn("Marco"));
    const inverse = await screen.findByRole("region", { name: "Relazioni inverse" });
    expect(inverse).toHaveTextContent("Anna → Famiglia: sorella");
    expect(within(inverse).queryByRole("button")).not.toBeInTheDocument();
    expect(within(inverse).queryByRole("textbox")).not.toBeInTheDocument();

    // A character nobody points to.
    await user.click(entryBtn("Anna"));
    expect(
      await screen.findByText("Nessun altro personaggio è collegato a questa scheda."),
    ).toBeInTheDocument();
  });

  it("names a relation target that was deleted and lets the author remove the relation", async () => {
    const user = userEvent.setup();
    ProjectService.ListBible.mockResolvedValue([ANNA]);
    await renderView();
    await user.click(entryBtn("Anna"));
    const form = await screen.findByRole("form", { name: "Scheda «Anna»" });
    expect(within(form).getByRole("combobox", { name: "Personaggio collegato" })).toHaveValue(
      "Scheda eliminata",
    );
    await user.click(within(form).getByRole("button", { name: "Rimuovi relazione 1" }));
    expect(within(form).queryByRole("group", { name: "Relazione 1" })).not.toBeInTheDocument();
  });

  it("shows the backend validation error and keeps the form", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(entryBtn("La torre"));
    const form = await screen.findByRole("form", { name: "Scheda «La torre»" });
    await user.type(within(form).getByLabelText("Atmosfera"), "cupa");
    ProjectService.SaveBibleEntry.mockRejectedValueOnce(appError("invalid_input"));
    await user.click(within(form).getByRole("button", { name: "Salva scheda" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "I dati inseriti non sono validi.",
    );
    expect(within(form).getByLabelText("Atmosfera")).toHaveValue("cupa");
    expect(useBibleStore.getState().dirty).toBe(true);
  });

  it("asks for confirmation before deleting, warning about the scenes, then removes the tag", async () => {
    const user = userEvent.setup();
    await renderView();
    useSceneStore.setState({ bibleIds: ["c2", "l1"] });
    await user.click(entryBtn("Marco"));
    await user.click(await screen.findByRole("button", { name: "Elimina" }));
    const dialog = await screen.findByRole("dialog", { name: /Eliminare «Marco»/ });
    expect(dialog).toHaveTextContent("Le scene che la usano perdono il tag");

    await user.click(within(dialog).getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(ProjectService.DeleteBibleEntry).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Elimina" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: /Eliminare «Marco»/ })).getByRole("button", {
        name: "Elimina",
      }),
    );
    expect(ProjectService.DeleteBibleEntry).toHaveBeenCalledWith("c2");
    await waitFor(() => expect(screen.queryByText("Marco")).not.toBeInTheDocument());
    expect(useSceneStore.getState().bibleIds).toEqual(["l1"]);
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("reports a failed delete inside the dialog", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(entryBtn("Marco"));
    await user.click(await screen.findByRole("button", { name: "Elimina" }));
    ProjectService.DeleteBibleEntry.mockRejectedValueOnce(appError("internal"));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Elimina" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Errore interno");
    expect(screen.getAllByText("Marco").length).toBeGreaterThan(0);
  });

  it("asks before discarding unsaved changes when another entry is chosen", async () => {
    const user = userEvent.setup();
    await renderView();
    await user.click(entryBtn("Marco"));
    const form = await screen.findByRole("form", { name: "Scheda «Marco»" });
    await user.type(within(form).getByLabelText("Obiettivi"), "vendetta");

    await user.click(entryBtn("La torre"));
    const dialog = await screen.findByRole("dialog", { name: "Modifiche non salvate" });
    await user.click(within(dialog).getByRole("button", { name: "Resta sulla scheda" }));
    expect(await screen.findByRole("form", { name: "Scheda «Marco»" })).toBeInTheDocument();
    expect(within(form).getByLabelText("Obiettivi")).toHaveValue("vendetta");

    await user.click(entryBtn("La torre"));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Scarta e continua" }),
    );
    expect(await screen.findByRole("form", { name: "Scheda «La torre»" })).toBeInTheDocument();
    expect(useBibleStore.getState().dirty).toBe(false);
  });

  it("shows a load error with a retry", async () => {
    const user = userEvent.setup();
    ProjectService.ListBible.mockRejectedValueOnce(appError("internal"));
    render(<BibleView />);
    await useBibleStore.getState().load();
    expect(await screen.findByRole("alert")).toHaveTextContent("Errore interno");
    await user.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByText("Anna")).toBeInTheDocument();
  });

  it("drops the entries when the project changes (reset)", async () => {
    await renderView();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    // A late answer from the previous project is ignored.
    let resolve: (v: unknown) => void = () => {};
    ProjectService.ListBible.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const pending = useBibleStore.getState().load();
    useBibleStore.getState().reset();
    resolve([ANNA]);
    await pending;
    expect(useBibleStore.getState().entries).toEqual([]);
    expect(useBibleStore.getState().status).toBe("idle");
  });

  it("restricts the list to the category chosen in the Navigator until «Mostra tutte»", async () => {
    const user = userEvent.setup();
    await renderView();
    useBibleStore.getState().setCategoryFilter(BibleCategory.BibleLocation);
    expect(await screen.findByText("Filtro: Luoghi")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Personaggi" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Luoghi" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mostra tutte" }));
    expect(screen.getByRole("region", { name: "Personaggi" })).toBeInTheDocument();
    expect(useBibleStore.getState().categoryFilter).toBeNull();
  });

  it("drops the filter when the project changes (reset)", () => {
    useBibleStore.getState().setCategoryFilter(BibleCategory.BibleLore);
    useBibleStore.getState().reset();
    expect(useBibleStore.getState().categoryFilter).toBeNull();
  });
});
