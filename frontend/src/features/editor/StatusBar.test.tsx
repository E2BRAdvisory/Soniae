import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { act, render, screen } from "@testing-library/react";
import { EVENTS } from "../../lib/events";
import {
  ProjectService,
  ProviderService,
  appError,
  draft,
  emit,
  listenerCount,
  node,
  providerConfig,
  resetBackend,
  roleMatrix,
  treeNode,
} from "../../test/backend";
import { useMatrixStore } from "../../stores/matrixStore";
import { AUTOSAVE_DELAY_MS, useSceneStore } from "../../stores/sceneStore";
import { useStatsStore } from "../../stores/statsStore";
import { useTreeStore } from "../../stores/treeStore";
import { StatusBar } from "./StatusBar";

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  resetBackend();
  useSceneStore.getState().reset();
  useStatsStore.getState().reset();
  useTreeStore.getState().reset();
  useMatrixStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

async function openScene(content = "l'alba è bella") {
  ProjectService.GetScene.mockResolvedValueOnce({
    node: node({ id: "s1", title: "Scena s1" }),
    draft: draft("s1", content, 1),
    bibleIds: null,
  });
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
}

describe("StatusBar", () => {
  it("shows the live statistics of the scene and the words of the book", async () => {
    useTreeStore.setState({
      tree: [treeNode({ id: "s1", wordCount: 12000 }), treeNode({ id: "s2", wordCount: 345 })],
    });
    render(<StatusBar />);
    await settle();
    // No scene open: only the book.
    expect(screen.queryByLabelText("Statistiche del testo")).toBeNull();
    expect(screen.getByLabelText("Parole del libro")).toHaveTextContent("Libro: 12.345 parole");

    await openScene();
    expect(screen.getByLabelText("Statistiche del testo")).toHaveTextContent(
      "4 parole · 14 battute · lettura ~1 min",
    );
    act(() => useStatsStore.getState().update("uno due tre quattro cinque"));
    expect(screen.getByLabelText("Statistiche del testo")).toHaveTextContent(
      "5 parole · 26 battute",
    );
  });

  it("shows the models of the Writer and the Reviewer from the role matrix", async () => {
    ProviderService.ListProviders.mockResolvedValue([
      providerConfig({ id: "ollama", name: "Ollama" }),
    ]);
    const base = roleMatrix();
    ProviderService.GetRoleMatrix.mockResolvedValue(
      roleMatrix({
        writer: { ...base.writer, providerId: "ollama", model: "gemma3:1b" },
      }),
    );
    render(<StatusBar />);
    await settle();
    expect(screen.getByLabelText("Modelli dei ruoli")).toHaveTextContent(
      "Writer: gemma3:1b (Ollama) · Reviewer: non configurato",
    );
  });

  it("reloads the models when the configuration changes in the Model Matrix window", async () => {
    render(<StatusBar />);
    await settle();
    expect(screen.getByLabelText("Modelli dei ruoli")).toHaveTextContent("Writer: non configurato");
    const base = roleMatrix();
    ProviderService.GetRoleMatrix.mockResolvedValue(
      roleMatrix({ writer: { ...base.writer, providerId: "p", model: "gpt-x" } }),
    );
    await act(async () => {
      emit(EVENTS.configChanged, {});
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByLabelText("Modelli dei ruoli")).toHaveTextContent("Writer: gpt-x");
  });

  it("says so when the models cannot be read, and releases the listener on unmount", async () => {
    ProviderService.GetRoleMatrix.mockRejectedValue(appError("internal"));
    const { unmount } = render(<StatusBar />);
    await settle();
    expect(screen.getByLabelText("Modelli dei ruoli")).toHaveTextContent("Modelli non disponibili");
    expect(listenerCount(EVENTS.configChanged)).toBe(1);
    unmount();
    expect(listenerCount(EVENTS.configChanged)).toBe(0);
  });

  it("shows «Salvato Xs fa» after a save and keeps counting", async () => {
    render(<StatusBar />);
    await openScene("uno");
    // Loaded, never saved here: no age to tell.
    expect(screen.getByLabelText("Ultimo salvataggio")).toHaveTextContent(/^Salvato$/);

    act(() => useSceneStore.getState().setContent("uno due", useSceneStore.getState().editorKey));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    });
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Ultimo salvataggio")).toHaveTextContent("Salvato 0s fa");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(7000);
    });
    expect(screen.getByLabelText("Ultimo salvataggio")).toHaveTextContent("Salvato 7s fa");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByLabelText("Ultimo salvataggio")).toHaveTextContent("Salvato 1 min fa");
  });

  it("hides the age while the text is not saved", async () => {
    render(<StatusBar />);
    await openScene("uno");
    act(() => useSceneStore.getState().setContent("uno due", useSceneStore.getState().editorKey));
    expect(screen.queryByLabelText("Ultimo salvataggio")).toBeNull();
  });

  it("drops the age with the scene", async () => {
    render(<StatusBar />);
    await openScene("uno");
    act(() => useSceneStore.getState().reset());
    expect(screen.queryByLabelText("Ultimo salvataggio")).toBeNull();
    expect(useSceneStore.getState().savedAt).toBeNull();
  });
});
