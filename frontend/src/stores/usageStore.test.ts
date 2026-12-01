import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);

import { StudioService, appError, resetBackend, usageTotals } from "../test/backend";
import { useUsageStore } from "./usageStore";

const ev = (over: Record<string, unknown> = {}) =>
  ({
    jobId: "j1",
    sceneId: "s1",
    role: "writer",
    providerId: "p1",
    model: "modello-a",
    tokensIn: 10,
    tokensOut: 5,
    tokensCached: 2,
    tokensCacheWrite: 1,
    ttftMs: 0,
    durationMs: 100,
    at: "2026-12-01T10:00:00Z",
    ...over,
  }) as never;

beforeEach(() => {
  resetBackend();
  useUsageStore.getState().reset();
});

describe("usageStore", () => {
  it("loads the summary since the session start and the latest 20 calls", async () => {
    StudioService.UsageSummary.mockResolvedValue([usageTotals()]);
    await useUsageStore.getState().start();
    const { status, totals, sessionStart } = useUsageStore.getState();
    expect(status).toBe("ready");
    expect(totals).toHaveLength(1);
    expect(StudioService.UsageSummary).toHaveBeenCalledWith(sessionStart);
    expect(StudioService.RecentUsage).toHaveBeenCalledWith(20);
  });

  it("averages the TTFT only over the calls that report it", async () => {
    StudioService.UsageSummary.mockResolvedValue([
      usageTotals({ calls: 1, avgTtftMs: 200, avgDurationMs: 1000 }),
    ]);
    await useUsageStore.getState().load();
    const s = useUsageStore.getState();
    s.applyEvent(ev({ ttftMs: 400, durationMs: 3000 }));
    s.applyEvent(ev({ ttftMs: 0, durationMs: 2000 })); // not streamed: no TTFT
    const row = useUsageStore.getState().totals[0]!;
    expect(row.calls).toBe(3);
    expect(row.avgTtftMs).toBe(300);
    expect(row.avgDurationMs).toBe(2000);
    expect(row.tokensCacheWrite).toBe(2);
    expect(useUsageStore.getState().recent[0]!.createdAt).toBe("2026-12-01T10:00:00Z");
  });

  it("ignores a stale load: the latest period wins", async () => {
    let slow!: (v: unknown) => void;
    StudioService.UsageSummary.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    const first = useUsageStore.getState().load();
    StudioService.UsageSummary.mockResolvedValueOnce([usageTotals({ tokensIn: 7 })]);
    await useUsageStore.getState().setPeriod("all");
    slow([usageTotals({ tokensIn: 999 })]);
    await first;
    expect(useUsageStore.getState().totals[0]!.tokensIn).toBe(7);
  });

  it("goes to no_project and clears the data on no_project_open", async () => {
    StudioService.UsageSummary.mockResolvedValueOnce([usageTotals()]);
    await useUsageStore.getState().load();
    StudioService.UsageSummary.mockRejectedValueOnce(appError("no_project_open"));
    await useUsageStore.getState().load();
    const s = useUsageStore.getState();
    expect(s.status).toBe("no_project");
    expect(s.totals).toEqual([]);
    expect(s.error).toBeNull();
  });

  it("reset drops the data and ignores a load still in flight", async () => {
    let slow!: (v: unknown) => void;
    StudioService.UsageSummary.mockImplementationOnce(() => new Promise((r) => (slow = r)));
    const p = useUsageStore.getState().load();
    useUsageStore.getState().reset();
    slow([usageTotals()]);
    await p;
    expect(useUsageStore.getState().status).toBe("idle");
    expect(useUsageStore.getState().totals).toEqual([]);
  });
});
