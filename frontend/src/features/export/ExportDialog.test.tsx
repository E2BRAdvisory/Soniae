import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProjectService, appError, resetBackend } from "../../test/backend";
import { TopBar } from "../../app/TopBar";
import { useGlobalShortcuts } from "../../app/useGlobalShortcuts";
import { useExportStore, EXPORT_FLUSH_FAILED_TEXT } from "../../stores/exportStore";
import { useProjectStore } from "../../stores/projectStore";
import { useSceneStore } from "../../stores/sceneStore";
import { ExportDialog } from "./ExportDialog";

function Harness() {
  useGlobalShortcuts();
  return (
    <>
      <TopBar />
      <ExportDialog />
    </>
  );
}

const RESULT = { path: "/out/Il romanzo.docx", bytes: 20480, scenes: 4, chapters: 2, words: 1234 };

let flush: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetBackend();
  useExportStore.getState().reset();
  useProjectStore.setState({ project: { path: "/p/a.soniae", title: "Il romanzo" }, booted: true });
  flush = vi.fn().mockResolvedValue(true);
  useSceneStore.setState({ flush } as never);
});

async function openDialog() {
  render(<Harness />);
  await userEvent.click(screen.getByRole("button", { name: "Export" }));
  return screen.getByRole("dialog", { name: "Esporta manoscritto" });
}

describe("ExportDialog", () => {
  it("opens from the enabled Export button and from the shortcut", async () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Export" })).toBeEnabled();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "e", ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole("dialog", { name: "Esporta manoscritto" })).toBeInTheDocument();
  });

  it("groups the options in fieldsets and starts with every state selected", async () => {
    const dialog = await openDialog();
    for (const name of ["Formato", "Scene da includere, per stato", "Titoli"]) {
      expect(within(dialog).getByRole("group", { name })).toBeInTheDocument();
    }
    for (const n of ["Bozza", "In revisione", "Da rivedere", "Approvata"]) {
      expect(within(dialog).getByRole("checkbox", { name: n })).toBeChecked();
    }
    expect(within(dialog).getByRole("button", { name: "Esporta" })).toBeDisabled();
  });

  it("flushes the scene before exporting and sends the input", async () => {
    const order: string[] = [];
    flush.mockImplementation(async () => (order.push("flush"), true));
    ProjectService.ExportManuscript.mockImplementation(async () => (order.push("export"), RESULT));
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("radio", { name: "EPUB 3 (.epub)" }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Bozza" }));
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Titoli degli atti" }));
    await userEvent.type(within(dialog).getByLabelText("Autore (facoltativo)"), " Anna ");
    await userEvent.type(within(dialog).getByLabelText("Sottotitolo (facoltativo)"), "Un mare");
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/libro.epub");
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));

    expect(await within(dialog).findByRole("status")).toBeInTheDocument();
    expect(order).toEqual(["flush", "export"]);
    expect(ProjectService.ExportManuscript).toHaveBeenCalledWith({
      format: "epub",
      path: "/out/libro.epub",
      statuses: ["in_review", "needs_revision", "approved"],
      includeSceneTitles: true,
      includeActTitles: false,
      subtitle: "Un mare",
      author: "Anna",
      overwrite: false,
    });
  });

  it("sends an empty list when every state is selected and shows the outcome", async () => {
    ProjectService.ExportManuscript.mockResolvedValue(RESULT);
    ProjectService.ChooseExportPath.mockResolvedValue("/out/Il romanzo.docx");
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Scegli…" }));
    expect(ProjectService.ChooseExportPath).toHaveBeenCalledWith("docx", "Il romanzo");
    expect(within(dialog).getByLabelText("File di destinazione")).toHaveValue(
      "/out/Il romanzo.docx",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    const ok = await within(dialog).findByRole("status");
    expect(ok).toHaveTextContent("/out/Il romanzo.docx");
    expect(ok).toHaveTextContent("1234 parole, 4 scene, 2 capitoli, 20 KB");
    expect(ProjectService.ExportManuscript).toHaveBeenCalledWith(
      expect.objectContaining({ format: "docx", statuses: [] }),
    );
  });

  it("blocks the export and warns when no state is selected", async () => {
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    for (const n of ["Bozza", "In revisione", "Da rivedere", "Approvata"]) {
      await userEvent.click(within(dialog).getByRole("checkbox", { name: n }));
    }
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Seleziona almeno uno stato");
    expect(within(dialog).getByRole("button", { name: "Esporta" })).toBeDisabled();
    await act(async () => {
      expect(await useExportStore.getState().run()).toBe(false);
    });
    expect(ProjectService.ExportManuscript).not.toHaveBeenCalled();
  });

  it("stops with an error when the scene cannot be saved", async () => {
    flush.mockResolvedValue(false);
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(EXPORT_FLUSH_FAILED_TEXT);
    expect(ProjectService.ExportManuscript).not.toHaveBeenCalled();
  });

  it.each([
    ["nothing_to_export", /niente da esportare/],
    ["io_error", /scrivere il file/],
  ])("shows the Italian message of %s", async (code, text) => {
    ProjectService.ExportManuscript.mockRejectedValue(appError(code));
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(text);
    expect(within(dialog).getByRole("button", { name: "Esporta" })).toBeEnabled();
  });

  it("keeps the typed path when the choose dialog is cancelled, and shows its errors", async () => {
    ProjectService.ChooseExportPath.mockResolvedValueOnce("");
    const dialog = await openDialog();
    const field = within(dialog).getByLabelText("File di destinazione");
    await userEvent.type(field, "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("button", { name: "Scegli…" }));
    await waitFor(() => expect(ProjectService.ChooseExportPath).toHaveBeenCalled());
    expect(field).toHaveValue("/out/a.docx");
    expect(within(dialog).queryByRole("alert")).toBeNull();

    ProjectService.ChooseExportPath.mockRejectedValueOnce(appError("internal"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Scegli…" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/Errore interno/);
  });

  it("follows the format with the extension of a chosen path", async () => {
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Markdown (.md)" }));
    expect(within(dialog).getByLabelText("File di destinazione")).toHaveValue("/out/a.md");
  });

  it("asks before replacing: confirming resends the same input with overwrite", async () => {
    ProjectService.ExportManuscript.mockRejectedValueOnce(appError("file_exists"));
    ProjectService.ExportManuscript.mockResolvedValueOnce(RESULT);
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Markdown (.md)" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("Il file a.md esiste già. Sostituirlo?");
    expect(ProjectService.ExportManuscript).toHaveBeenCalledTimes(1);
    expect(ProjectService.ExportManuscript.mock.calls[0][0].overwrite).toBe(false);
    await userEvent.click(within(ask).getByRole("button", { name: "Sostituisci" }));
    expect(await screen.findByRole("status")).toHaveTextContent("/out/Il romanzo.docx");
    expect(ProjectService.ExportManuscript).toHaveBeenCalledTimes(2);
    const [first, second] = ProjectService.ExportManuscript.mock.calls.map((c) => c[0]);
    expect(second).toEqual({ ...first, overwrite: true });
    expect(second.format).toBe("md");
  });

  it("does not resend when the replacement is refused, and a later export asks again", async () => {
    ProjectService.ExportManuscript.mockRejectedValue(appError("file_exists"));
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    const ask = await screen.findByRole("alertdialog");
    await userEvent.click(within(ask).getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(ProjectService.ExportManuscript).toHaveBeenCalledTimes(1);
    expect(useExportStore.getState().overwritePending).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    await screen.findByRole("alertdialog");
    expect(ProjectService.ExportManuscript).toHaveBeenCalledTimes(2);
    expect(ProjectService.ExportManuscript.mock.calls[1][0].overwrite).toBe(false);
  });

  it("drops the options and any answer in flight when the project changes", async () => {
    let finish: (r: typeof RESULT) => void = () => {};
    ProjectService.ExportManuscript.mockReturnValue(new Promise((r) => (finish = r)));
    const dialog = await openDialog();
    await userEvent.type(within(dialog).getByLabelText("File di destinazione"), "/out/a.docx");
    await userEvent.type(within(dialog).getByLabelText("Autore (facoltativo)"), "Anna");
    await userEvent.click(within(dialog).getByRole("button", { name: "Esporta" }));
    await waitFor(() => expect(ProjectService.ExportManuscript).toHaveBeenCalled());
    act(() => useExportStore.getState().reset());
    await act(async () => finish(RESULT));
    const s = useExportStore.getState();
    expect(s.result).toBeNull();
    expect(s.author).toBe("");
    expect(s.open).toBe(false);
  });
});
