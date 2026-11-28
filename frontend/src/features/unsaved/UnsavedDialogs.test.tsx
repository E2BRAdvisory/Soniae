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
import { BibleCategory, type ProjectMeta } from "../../lib/backend";
import { AppService, ProjectService, appError, resetBackend } from "../../test/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { useProjectStore } from "../../stores/projectStore";
import {
  confirmUnsavedForms,
  dirtyForms,
  registerUnsavedForm,
  resetUnsaved,
  useUnsavedStore,
} from "../../stores/unsavedStore";
import { BibleEditor } from "../bible/BibleEditor";
import { ProjectView } from "../project/ProjectView";
import { UnsavedDialogs } from "./UnsavedDialogs";

const META: ProjectMeta = {
  id: "p1",
  title: "Il romanzo",
  genre: "",
  logline: "",
  tone: "",
  pov: "",
  tense: "",
  styleGuide: "",
  createdAt: "2026-11-01T10:00:00Z",
  updatedAt: "2026-11-02T10:00:00Z",
};

beforeEach(() => {
  resetBackend();
  resetUnsaved();
  useBibleStore.getState().reset();
  useProjectMetaStore.getState().reset();
  useProjectStore.setState({ project: { path: "/p/a.soniae", title: META.title } });
  ProjectService.GetProjectMeta.mockResolvedValue(META);
  ProjectService.UpdateProjectMeta.mockImplementation(async (m: ProjectMeta) => ({ ...m }));
});

function fakeForm(over: Partial<Parameters<typeof registerUnsavedForm>[0]> = {}) {
  const save = vi.fn().mockResolvedValue(true);
  registerUnsavedForm({
    id: "f",
    label: "la scheda della Story Bible",
    isDirty: () => true,
    canSave: () => true,
    save,
    ...over,
  });
  return save;
}

describe("leaving the project: Salva / Scarta / Annulla", () => {
  it("names the form and offers the three choices; Salva saves", async () => {
    const save = fakeForm();
    render(<UnsavedDialogs />);
    const p = confirmUnsavedForms();
    const dialog = await screen.findByRole("dialog", { name: "Modifiche non salvate" });
    expect(dialog).toHaveTextContent("la scheda della Story Bible");
    expect(within(dialog).getByRole("button", { name: "Annulla" })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole("button", { name: "Salva" }));
    expect(await p).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("Scarta goes on without saving and Annulla stops", async () => {
    const save = fakeForm();
    render(<UnsavedDialogs />);
    const p1 = confirmUnsavedForms();
    await userEvent.click(await screen.findByRole("button", { name: "Scarta" }));
    expect(await p1).toBe(true);
    expect(save).not.toHaveBeenCalled();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const p2 = confirmUnsavedForms();
    await userEvent.click(await screen.findByRole("button", { name: "Annulla" }));
    expect(await p2).toBe(false);
  });

  it("Escape cancels", async () => {
    fakeForm();
    render(<UnsavedDialogs />);
    const p = confirmUnsavedForms();
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    expect(await p).toBe(false);
  });

  it("an invalid form hides Salva", async () => {
    fakeForm({ canSave: () => false });
    render(<UnsavedDialogs />);
    const p = confirmUnsavedForms();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Salva" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Scarta" })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
    expect(await p).toBe(false);
  });
});

describe("quitting after a failed save", () => {
  it("«Esci comunque» quits, «Annulla» stays", async () => {
    render(<UnsavedDialogs />);
    useUnsavedStore.getState().showQuit(["il testo della scena aperta"]);
    const dialog = await screen.findByRole("dialog", { name: "Modifiche non salvate" });
    expect(dialog).toHaveTextContent("il testo della scena aperta");
    await userEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(AppService.QuitWithoutSaving).not.toHaveBeenCalled();

    useUnsavedStore.getState().showQuit(["il beat della scena"]);
    await userEvent.click(await screen.findByRole("button", { name: "Esci comunque" }));
    expect(AppService.QuitWithoutSaving).toHaveBeenCalledTimes(1);
  });

  it("shows the error when the quit fails", async () => {
    AppService.QuitWithoutSaving.mockRejectedValue(appError("internal"));
    render(<UnsavedDialogs />);
    useUnsavedStore.getState().showQuit(["x"]);
    await userEvent.click(await screen.findByRole("button", { name: "Esci comunque" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});

describe("the forms register themselves", () => {
  it("a Story Bible entry with edits is dirty, saveable when valid, and unregisters on unmount", async () => {
    ProjectService.SaveBibleEntry.mockImplementation(async (e: Record<string, unknown>) => ({
      ...e,
      id: "n1",
      updatedAt: "",
    }));
    const { unmount } = render(<BibleEditor target={{ create: BibleCategory.BibleCharacter }} />);
    expect(dirtyForms()).toHaveLength(0);

    await userEvent.type(screen.getByLabelText(/Nome/), "Anna");
    const [form] = dirtyForms();
    expect(form.label).toBe("la scheda della Story Bible");
    expect(form.canSave()).toBe(true);
    expect(await form.save()).toBe(true);
    expect(ProjectService.SaveBibleEntry).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Anna" }),
    );

    unmount();
    expect(dirtyForms()).toHaveLength(0);
  });

  it("a failed save of the entry is reported to the guard (the form shows the error)", async () => {
    ProjectService.SaveBibleEntry.mockRejectedValue(appError("internal"));
    render(<BibleEditor target={{ create: BibleCategory.BibleLocation }} />);
    await userEvent.type(screen.getByLabelText(/Nome/), "Faro");
    expect(await dirtyForms()[0].save()).toBe(false);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("Project and pipeline settings forms register when edited", async () => {
    ProjectService.UpdateProjectSettings.mockImplementation(async (s: unknown) => s);
    render(<ProjectView />);
    const meta = await screen.findByRole("form", { name: "Progetto" });
    await screen.findByRole("form", { name: "Impostazioni pipeline" });
    expect(dirtyForms()).toHaveLength(0);

    await userEvent.type(within(meta).getByLabelText("Genere"), "Noir");
    expect(dirtyForms().map((f) => f.id)).toEqual(["project-meta"]);
    expect(await dirtyForms()[0].save()).toBe(true);
    expect(ProjectService.UpdateProjectMeta).toHaveBeenCalled();
    await waitFor(() => expect(dirtyForms()).toHaveLength(0));

    await userEvent.clear(within(meta).getByLabelText(/Titolo/));
    expect(dirtyForms()[0].canSave()).toBe(false);
    expect(await dirtyForms()[0].save()).toBe(false);

    const pipeline = screen.getByRole("form", { name: "Impostazioni pipeline" });
    await userEvent.clear(within(pipeline).getByLabelText("Paragrafi di contesto"));
    await userEvent.type(within(pipeline).getByLabelText("Paragrafi di contesto"), "5");
    expect(
      dirtyForms()
        .map((f) => f.id)
        .sort(),
    ).toEqual(["project-meta", "project-settings"]);
  });
});
