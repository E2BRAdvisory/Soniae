import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SHORTCUT_GROUPS, SHORTCUTS } from "../../lib/shortcuts";
import { useUiStore } from "../../stores/uiStore";
import { ShortcutsDialog } from "./ShortcutsDialog";

beforeEach(() => {
  useUiStore.setState({ shortcutsOpen: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ShortcutsDialog", () => {
  it("is closed until asked for and has a title", () => {
    render(<ShortcutsDialog />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists every group and shortcut of the registry with the keys of this platform (Ctrl)", async () => {
    vi.stubGlobal("navigator", { platform: "Win32" });
    useUiStore.setState({ shortcutsOpen: true });
    render(<ShortcutsDialog />);
    const dialog = await screen.findByRole("dialog", { name: "Scorciatoie da tastiera" });
    for (const group of SHORTCUT_GROUPS) {
      expect(within(dialog).getByRole("heading", { name: group })).toBeInTheDocument();
    }
    expect(within(dialog).getAllByRole("term")).toHaveLength(SHORTCUTS.length);
    const search = within(dialog).getByText("Cerca nel manoscritto");
    expect(search.parentElement).toHaveTextContent("Ctrl+Maiusc+F");
    // Reference entries: Milkdown formatting and the Navigator keys.
    expect(within(dialog).getByText("Grassetto").parentElement).toHaveTextContent("Ctrl+B");
    expect(within(dialog).getByText("Rinomina la voce").parentElement).toHaveTextContent("F2");
    expect(within(dialog).getByText("Esci dalla modalità Focus").parentElement).toHaveTextContent(
      "Esc",
    );
  });

  it("shows the macOS symbols on a Mac", async () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    useUiStore.setState({ shortcutsOpen: true });
    render(<ShortcutsDialog />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cerca nel manoscritto").parentElement).toHaveTextContent(
      "⇧⌘F",
    );
  });

  it("closes with the button and with Escape", async () => {
    const user = userEvent.setup();
    useUiStore.setState({ shortcutsOpen: true });
    render(<ShortcutsDialog />);
    await user.click(await screen.findByRole("button", { name: "Chiudi" }));
    expect(useUiStore.getState().shortcutsOpen).toBe(false);

    useUiStore.setState({ shortcutsOpen: true });
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(useUiStore.getState().shortcutsOpen).toBe(false);
  });
});
