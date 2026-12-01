import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { AppService, appError, emit, listenerCount, resetBackend, uiPrefs } from "../test/backend";
import { EVENTS } from "../lib/events";
import { DEFAULT_PREFS, startUiPrefs, themeChoice, useUiPrefsStore } from "./uiPrefsStore";

const store = () => useUiPrefsStore.getState();

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetBackend();
  store().reset();
});

describe("load", () => {
  it("reads the preferences from the backend", async () => {
    AppService.GetUIPrefs.mockResolvedValue(uiPrefs({ theme: "dark", editorFontSize: 20 }));
    await store().load();
    expect(store().status).toBe("ready");
    expect(store().prefs).toEqual(uiPrefs({ theme: "dark", editorFontSize: 20 }));
    expect(store().saved).toEqual(store().prefs);
  });

  it("keeps the defaults and says so when the backend cannot answer", async () => {
    AppService.GetUIPrefs.mockRejectedValue(appError("internal"));
    await store().load();
    expect(store().status).toBe("error");
    expect(store().error).toMatch(/^Preferenze non lette: /);
    expect(store().prefs).toEqual(DEFAULT_PREFS);
  });

  it("only the newest load counts", async () => {
    const first = deferred<ReturnType<typeof uiPrefs>>();
    AppService.GetUIPrefs.mockReturnValueOnce(first.promise);
    AppService.GetUIPrefs.mockResolvedValueOnce(uiPrefs({ theme: "light" }));
    const slow = store().load();
    await store().load();
    first.resolve(uiPrefs({ theme: "dark" }));
    await slow;
    expect(store().prefs.theme).toBe("light");
  });

  it("an unknown theme from the backend falls back to the system one", () => {
    expect(themeChoice("sepia")).toBe("system");
    expect(themeChoice("dark")).toBe("dark");
  });
});

describe("soniae:ui:prefs", () => {
  it("follows the event of the other window and releases the listener", async () => {
    const off = startUiPrefs();
    await vi.waitFor(() => expect(store().status).toBe("ready"));
    expect(listenerCount(EVENTS.uiPrefs)).toBe(1);
    emit(EVENTS.uiPrefs, { prefs: uiPrefs({ typewriter: true, editorWidth: 900 }) });
    expect(store().prefs).toEqual(uiPrefs({ typewriter: true, editorWidth: 900 }));
    expect(store().saved).toEqual(store().prefs);
    off();
    expect(listenerCount(EVENTS.uiPrefs)).toBe(0);
    emit(EVENTS.uiPrefs, { prefs: uiPrefs({ theme: "dark" }) });
    expect(store().prefs.theme).toBe("system");
  });

  it("during a save the event only updates the confirmed value, so the newest choice is not undone", async () => {
    const off = startUiPrefs();
    await vi.waitFor(() => expect(store().status).toBe("ready"));
    const pending = deferred<void>();
    AppService.SetUIPrefs.mockReturnValueOnce(pending.promise);
    const saving = store().save({ theme: "dark" });
    emit(EVENTS.uiPrefs, { prefs: uiPrefs({ theme: "light" }) }); // echo of an older save
    expect(store().prefs.theme).toBe("dark");
    expect(store().saved.theme).toBe("light");
    pending.resolve();
    await saving;
    expect(store().prefs.theme).toBe("dark");
    expect(store().saved.theme).toBe("dark");
    off();
  });
});

describe("save", () => {
  it("shows the change at once and sends the whole preferences", async () => {
    const pending = deferred<void>();
    AppService.SetUIPrefs.mockReturnValueOnce(pending.promise);
    const saving = store().save({ editorFontSize: 20 });
    expect(store().prefs.editorFontSize).toBe(20);
    pending.resolve();
    expect(await saving).toBe(true);
    expect(AppService.SetUIPrefs).toHaveBeenCalledWith(uiPrefs({ editorFontSize: 20 }));
    expect(store().error).toBeNull();
  });

  it("rolls back to the last confirmed value and reports the refusal", async () => {
    AppService.SetUIPrefs.mockRejectedValue(appError("invalid_input"));
    store().preview({ editorWidth: 900 }); // slider being dragged
    expect(await store().save({ editorWidth: 1200 })).toBe(false);
    expect(store().prefs).toEqual(DEFAULT_PREFS);
    expect(store().error).toMatch(/^Preferenze non salvate: /);
    store().clearError();
    expect(store().error).toBeNull();
  });

  it("a failure of an older save does not undo a newer one", async () => {
    const older = deferred<void>();
    AppService.SetUIPrefs.mockReturnValueOnce(older.promise);
    AppService.SetUIPrefs.mockResolvedValueOnce(undefined);
    const first = store().save({ theme: "dark" });
    const second = store().save({ typewriter: true });
    older.reject(appError("internal"));
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(store().prefs).toEqual(uiPrefs({ theme: "dark", typewriter: true }));
    expect(store().error).toBeNull();
  });

  it("preview changes only what is shown", () => {
    store().preview({ editorFontSize: 22 });
    expect(store().prefs.editorFontSize).toBe(22);
    expect(store().saved.editorFontSize).toBe(17);
    expect(AppService.SetUIPrefs).not.toHaveBeenCalled();
  });
});
