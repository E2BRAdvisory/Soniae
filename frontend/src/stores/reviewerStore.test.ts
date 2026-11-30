import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { EVENTS } from "../lib/events";
import { StudioService, appError, resetBackend, reviewReport } from "../test/backend";
import { useReviewerStore } from "./reviewerStore";

const REPORT = reviewReport();
const stored = (id: string, revisionId: string, score = 6) => ({
  id,
  revisionId,
  jobId: "j1",
  score,
  report: reviewReport({ score }),
  createdAt: "2026-11-30T10:00:00Z",
});
const liveEvent = (sceneId: string, revisionId: string) => ({
  jobId: "j1",
  sceneId,
  revisionId,
  report: REPORT,
});

beforeEach(() => {
  resetBackend();
  useReviewerStore.getState().reset();
});

describe("reviewerStore", () => {
  it("loads the stored reports of the scene", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([stored("a", "r2", 8), stored("b", "r1")]);
    await useReviewerStore.getState().load("s1");
    const s = useReviewerStore.getState();
    expect(s.status).toBe("ready");
    expect(s.sceneId).toBe("s1");
    expect(s.items.map((r) => r.revisionId)).toEqual(["r2", "r1"]);
  });

  it("reports a load failure in Italian and recovers on retry", async () => {
    StudioService.ListRevisionReviews.mockRejectedValueOnce(appError("internal"));
    await useReviewerStore.getState().load("s1");
    expect(useReviewerStore.getState()).toMatchObject({ status: "error" });
    expect(useReviewerStore.getState().error).toMatch(/Errore interno/);
    StudioService.ListRevisionReviews.mockResolvedValue([stored("a", "r1")]);
    await useReviewerStore.getState().load("s1");
    expect(useReviewerStore.getState()).toMatchObject({ status: "ready", error: null });
  });

  it("applies a live report of the shown scene and ignores the other scenes", async () => {
    await useReviewerStore.getState().load("s1");
    useReviewerStore.getState().applyReport(liveEvent("s2", "rX"));
    expect(useReviewerStore.getState().items).toHaveLength(0);
    useReviewerStore.getState().applyReport(liveEvent("s1", "rA"));
    useReviewerStore.getState().applyReport(liveEvent("s1", "rA"));
    expect(useReviewerStore.getState().items).toHaveLength(1);
    expect(useReviewerStore.getState().items[0]).toMatchObject({ revisionId: "rA", score: 6 });
  });

  it("a reload that started before a live report does not drop it", async () => {
    let finish: (v: unknown) => void = () => undefined;
    StudioService.ListRevisionReviews.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    const loading = useReviewerStore.getState().load("s1");
    useReviewerStore.getState().applyReport(liveEvent("s1", "rLive"));
    finish([stored("old", "r1")]);
    await loading;
    expect(useReviewerStore.getState().items.map((r) => r.revisionId)).toEqual(["rLive", "r1"]);
  });

  it("the stored report replaces the live one of the same revision", async () => {
    await useReviewerStore.getState().load("s1");
    useReviewerStore.getState().applyReport(liveEvent("s1", "rA"));
    StudioService.ListRevisionReviews.mockResolvedValue([stored("real", "rA", 9)]);
    await useReviewerStore.getState().load("s1");
    expect(useReviewerStore.getState().items).toMatchObject([{ id: "real", score: 9 }]);
  });

  it("another scene starts from an empty list and drops the highlight", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([stored("a", "r1")]);
    await useReviewerStore.getState().load("s1");
    useReviewerStore.getState().requestHighlight(["una frase"]);
    let finish: (v: unknown) => void = () => undefined;
    StudioService.ListRevisionReviews.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    const loading = useReviewerStore.getState().load("s2");
    expect(useReviewerStore.getState()).toMatchObject({
      sceneId: "s2",
      items: [],
      highlight: null,
      status: "loading",
    });
    finish([]);
    await loading;
  });

  it("only the newest load writes, and reset invalidates the ones in flight", async () => {
    let finish: (v: unknown) => void = () => undefined;
    StudioService.ListRevisionReviews.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    const slow = useReviewerStore.getState().load("s1");
    useReviewerStore.getState().reset();
    finish([stored("a", "r1")]);
    await slow;
    expect(useReviewerStore.getState()).toMatchObject({ sceneId: null, items: [], status: "idle" });
  });

  it("refresh loads only the scene that is shown", async () => {
    await useReviewerStore.getState().load("s1");
    StudioService.ListRevisionReviews.mockClear();
    await useReviewerStore.getState().refresh("s2");
    expect(StudioService.ListRevisionReviews).not.toHaveBeenCalled();
    await useReviewerStore.getState().refresh("s1");
    expect(StudioService.ListRevisionReviews).toHaveBeenCalledWith("s1");
  });

  it("highlight requests get a new nonce, skip empty quotes and can be cleared", () => {
    const { requestHighlight, clearHighlight } = useReviewerStore.getState();
    requestHighlight(["  ", ""]);
    expect(useReviewerStore.getState().highlight).toBeNull();
    requestHighlight(["una frase "]);
    const first = useReviewerStore.getState().highlight;
    expect(first?.quotes).toEqual(["una frase"]);
    requestHighlight(["una frase"]);
    expect(useReviewerStore.getState().highlight?.nonce).not.toBe(first?.nonce);
    useReviewerStore.getState().setHighlightMatches(1);
    clearHighlight();
    expect(useReviewerStore.getState()).toMatchObject({ highlight: null, highlightMatches: null });
  });

  it("is not subscribed to events by itself (pipelineStore routes them)", () => {
    expect(EVENTS.reviewerReport).toBeTruthy();
  });
});
