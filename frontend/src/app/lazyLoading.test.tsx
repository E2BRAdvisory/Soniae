import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { act, render, screen } from "@testing-library/react";
import { ProjectService, resetBackend } from "../test/backend";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore } from "../stores/uiStore";
import { App } from "./App";
import { lazy } from "react";
import userEvent from "@testing-library/user-event";
import { LazyBoundary, OnFirstOpen } from "./lazy";

describe("OnFirstOpen", () => {
  it("renders nothing until the first opening, then keeps the children mounted", () => {
    const { rerender } = render(
      <OnFirstOpen open={false}>
        <p>dialogo</p>
      </OnFirstOpen>,
    );
    expect(screen.queryByText("dialogo")).not.toBeInTheDocument();
    rerender(
      <OnFirstOpen open>
        <p>dialogo</p>
      </OnFirstOpen>,
    );
    expect(screen.getByText("dialogo")).toBeInTheDocument();
    rerender(
      <OnFirstOpen open={false}>
        <p>dialogo</p>
      </OnFirstOpen>,
    );
    expect(screen.getByText("dialogo")).toBeInTheDocument();
  });
});

describe("LazyBoundary", () => {
  it("shows an Italian message and a reload button when the chunk fails to load", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, reload },
      configurable: true,
    });
    const Broken = lazy(() =>
      Promise.reject(new Error("Failed to fetch dynamically imported module")),
    );
    render(
      <>
        <p>resto dell'app</p>
        <LazyBoundary fallback={null}>
          <Broken />
        </LazyBoundary>
      </>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Non sono riuscito a caricare");
    expect(screen.getByText("resto dell'app")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(reload).toHaveBeenCalledTimes(1);
    Object.defineProperty(window, "location", { value: original, configurable: true });
    err.mockRestore();
  });
});

describe("lazy chunks of the app", () => {
  beforeEach(() => {
    resetBackend();
    useProjectStore.setState({
      booted: false,
      project: null,
      recent: [],
      error: null,
      pendingCreate: null,
      busy: false,
      generation: 0,
    });
    useUiStore.setState({ shortcutsOpen: false, preferencesOpen: false });
    ProjectService.ListRecentProjects.mockResolvedValue(null);
    window.location.hash = "";
  });

  it("downloads the shortcuts dialog the first time it opens", async () => {
    render(<App />);
    expect(await screen.findByText("Nessun progetto recente.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    act(() => useUiStore.getState().openShortcuts());
    expect(await screen.findByRole("dialog", { name: "Scorciatoie da tastiera" })).toBeVisible();
  });

  it("downloads the preferences dialog the first time it opens", async () => {
    render(<App />);
    expect(await screen.findByText("Nessun progetto recente.")).toBeInTheDocument();
    act(() => useUiStore.getState().openPreferences());
    expect(await screen.findByRole("dialog", { name: "Preferenze" })).toBeVisible();
  });

  it("loads the Model Matrix window on its own route", async () => {
    window.location.hash = "#/matrix";
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Model Matrix/i, level: 1 })).toBeVisible();
    expect(screen.queryByText("Nessun progetto recente.")).not.toBeInTheDocument();
  });
});
