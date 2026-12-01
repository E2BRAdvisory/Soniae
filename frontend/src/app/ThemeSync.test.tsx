import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ThemeProvider, useColorScheme } from "@mui/material/styles";
import { theme } from "./theme";
import { ThemeSync } from "./ThemeSync";
import { useUiPrefsStore } from "../stores/uiPrefsStore";
import { uiPrefs } from "../test/backend";

function Mode() {
  const { mode } = useColorScheme();
  return <output aria-label="modo">{mode}</output>;
}

function setup() {
  return render(
    <ThemeProvider theme={theme} defaultMode="system" storageManager={null}>
      <ThemeSync />
      <Mode />
    </ThemeProvider>,
  );
}

beforeEach(() => {
  useUiPrefsStore.getState().reset();
  vi.stubGlobal(
    "matchMedia",
    (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
      }) as unknown as MediaQueryList,
  );
});

describe("ThemeSync", () => {
  it("leaves the mode alone until the preferences are loaded, then follows them", () => {
    setup();
    expect(screen.getByLabelText("modo")).toHaveTextContent("system");
    act(() => useUiPrefsStore.setState({ prefs: uiPrefs({ theme: "dark" }) })); // not loaded yet
    expect(screen.getByLabelText("modo")).toHaveTextContent("system");

    act(() => useUiPrefsStore.setState({ status: "ready" }));
    expect(screen.getByLabelText("modo")).toHaveTextContent("dark");

    act(() => useUiPrefsStore.setState({ prefs: uiPrefs({ theme: "light" }) }));
    expect(screen.getByLabelText("modo")).toHaveTextContent("light");
    act(() => useUiPrefsStore.setState({ prefs: uiPrefs({ theme: "system" }) }));
    expect(screen.getByLabelText("modo")).toHaveTextContent("system");
  });

  it("treats an unknown theme as the system one", () => {
    useUiPrefsStore.setState({ status: "ready", prefs: uiPrefs({ theme: "sepia" }) });
    setup();
    expect(screen.getByLabelText("modo")).toHaveTextContent("system");
  });
});
