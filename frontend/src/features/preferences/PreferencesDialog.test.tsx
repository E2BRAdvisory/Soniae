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
import { AppService, appError, resetBackend, uiPrefs } from "../../test/backend";
import { DEFAULT_PREFS, useUiPrefsStore } from "../../stores/uiPrefsStore";
import { useUiStore } from "../../stores/uiStore";
import { PreferencesDialog } from "./PreferencesDialog";

beforeEach(() => {
  resetBackend();
  useUiPrefsStore.getState().reset();
  useUiPrefsStore.setState({ status: "ready" });
  useUiStore.setState({ preferencesOpen: true });
});

const dialog = () => screen.findByRole("dialog", { name: "Preferenze" });

describe("PreferencesDialog", () => {
  it("shows the current preferences, with a preview", async () => {
    useUiPrefsStore.setState({
      prefs: uiPrefs({ theme: "dark", editorFontSize: 20, typewriter: true }),
    });
    render(<PreferencesDialog />);
    const d = within(await dialog());
    expect(d.getByRole("radio", { name: "Scuro" })).toBeChecked();
    expect(d.getByRole("slider", { name: /Dimensione del testo/ })).toHaveValue("20");
    expect(d.getByRole("switch", { name: "Macchina da scrivere" })).toBeChecked();
    expect(d.getByRole("region", { name: "Anteprima" })).toHaveTextContent("Il vento aveva smesso");
  });

  it("saves the theme at once", async () => {
    const user = userEvent.setup();
    render(<PreferencesDialog />);
    await user.click(within(await dialog()).getByRole("radio", { name: "Chiaro" }));
    expect(AppService.SetUIPrefs).toHaveBeenCalledWith(uiPrefs({ theme: "light" }));
    expect(useUiPrefsStore.getState().prefs.theme).toBe("light");
  });

  it("saves the typewriter switch", async () => {
    const user = userEvent.setup();
    render(<PreferencesDialog />);
    await user.click(within(await dialog()).getByRole("switch", { name: "Macchina da scrivere" }));
    expect(AppService.SetUIPrefs).toHaveBeenCalledWith(uiPrefs({ typewriter: true }));
  });

  it("a slider previews while it moves and saves when it is released (keyboard)", async () => {
    const user = userEvent.setup();
    render(<PreferencesDialog />);
    const slider = within(await dialog()).getByRole("slider", { name: /Dimensione del testo/ });
    slider.focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(useUiPrefsStore.getState().prefs.editorFontSize).toBe(18));
    expect(screen.getByText("Dimensione del testo: 18 px")).toBeInTheDocument();
    expect(AppService.SetUIPrefs).toHaveBeenCalledWith(uiPrefs({ editorFontSize: 18 }));

    const width = within(await dialog()).getByRole("slider", { name: /Larghezza della colonna/ });
    width.focus();
    await user.keyboard("{ArrowLeft}");
    await waitFor(() =>
      expect(AppService.SetUIPrefs).toHaveBeenLastCalledWith(
        uiPrefs({ editorFontSize: 18, editorWidth: 740 }),
      ),
    );
  });

  it("puts the previous value back and says why when the backend refuses", async () => {
    const user = userEvent.setup();
    AppService.SetUIPrefs.mockRejectedValue(appError("invalid_input"));
    render(<PreferencesDialog />);
    await user.click(within(await dialog()).getByRole("radio", { name: "Scuro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Preferenze non salvate");
    expect(useUiPrefsStore.getState().prefs).toEqual(DEFAULT_PREFS);
    expect(within(await dialog()).getByRole("radio", { name: "Come il sistema" })).toBeChecked();
  });

  it("closes with the button", async () => {
    const user = userEvent.setup();
    render(<PreferencesDialog />);
    await user.click(within(await dialog()).getByRole("button", { name: "Chiudi" }));
    expect(useUiStore.getState().preferencesOpen).toBe(false);
  });
});
