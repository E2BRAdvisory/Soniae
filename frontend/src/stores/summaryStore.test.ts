import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { act } from "@testing-library/react";
import { JobStatus } from "../lib/backend";
import { EVENTS } from "../lib/events";
import {
  ProjectService,
  StudioService,
  appError,
  emit,
  listenerCount,
  resetBackend,
} from "../test/backend";
import { startSummaryListeners, useSummaryStore } from "./summaryStore";
import { useTreeStore } from "./treeStore";

const info = (over: Record<string, unknown> = {}) => ({
  jobId: "sj1",
  sceneId: "s1",
  mode: "summarize",
  status: JobStatus.JobRunning,
  facts: [],
  errorCode: "",
  ...over,
});
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

let off: () => void;

beforeEach(() => {
  resetBackend();
  useSummaryStore.getState().reset();
  useTreeStore.getState().reset();
  off = startSummaryListeners();
  return () => off();
});

describe("summaryStore", () => {
  it("follows the Summarizer job: running, then completed with the facts and a tree refresh", async () => {
    StudioService.GetJob.mockResolvedValue(info());
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    expect(useSummaryStore.getState().byScene.s1.status).toBe("running");
    ProjectService.GetTree.mockClear();
    StudioService.GetJob.mockResolvedValue(
      info({ status: JobStatus.JobCompleted, facts: ["Anna ha la chiave"] }),
    );
    emit(EVENTS.pipelineStage, { jobId: "sj1", sceneId: "s1", stage: "completed", iteration: 0 });
    await settle();
    expect(useSummaryStore.getState().byScene.s1).toMatchObject({
      status: "completed",
      facts: ["Anna ha la chiave"],
    });
    expect(ProjectService.GetTree).toHaveBeenCalled();
  });

  it("covers a job that ended before track() returned (events can come first)", async () => {
    StudioService.GetJob.mockResolvedValue(info({ status: JobStatus.JobCompleted, facts: ["f"] }));
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    expect(useSummaryStore.getState().byScene.s1.status).toBe("completed");
  });

  it("shows the Italian message of a failed job (summary_invalid_json)", async () => {
    StudioService.GetJob.mockResolvedValue(
      info({ status: JobStatus.JobFailed, errorCode: "summary_invalid_json" }),
    );
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    const e = useSummaryStore.getState().byScene.s1;
    expect(e).toMatchObject({ status: "failed", errorCode: "summary_invalid_json" });
    expect(e.error).toMatch(/Riassuntore/);
  });

  it("an error event of the job is confirmed with GetJob", async () => {
    StudioService.GetJob.mockResolvedValue(info());
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    StudioService.GetJob.mockResolvedValue(
      info({ status: JobStatus.JobFailed, errorCode: "role_not_configured" }),
    );
    emit(EVENTS.pipelineError, {
      jobId: "sj1",
      sceneId: "s1",
      code: "role_not_configured",
      message: "x",
    });
    await settle();
    expect(useSummaryStore.getState().byScene.s1).toMatchObject({
      status: "failed",
      errorCode: "role_not_configured",
    });
  });

  it("a failed GetJob is reported as a failure, not swallowed", async () => {
    StudioService.GetJob.mockRejectedValue(appError("not_found"));
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    expect(useSummaryStore.getState().byScene.s1).toMatchObject({
      status: "failed",
      errorCode: "not_found",
    });
  });

  it("ignores events of other jobs and scenes", async () => {
    StudioService.GetJob.mockResolvedValue(info());
    useSummaryStore.getState().track("s1", "sj1");
    await settle();
    StudioService.GetJob.mockClear();
    emit(EVENTS.pipelineStage, { jobId: "other", sceneId: "s1", stage: "completed", iteration: 0 });
    emit(EVENTS.pipelineStage, { jobId: "sj1", sceneId: "s2", stage: "completed", iteration: 0 });
    emit(EVENTS.pipelineError, { jobId: "other", sceneId: "s1", code: "internal", message: "x" });
    await settle();
    expect(StudioService.GetJob).not.toHaveBeenCalled();
    expect(useSummaryStore.getState().byScene.s1.status).toBe("running");
  });

  it("clear drops the entry and reset drops everything, ignoring late answers", async () => {
    let finish: (v: unknown) => void = () => undefined;
    StudioService.GetJob.mockReturnValue(
      new Promise((r) => {
        finish = r;
      }),
    );
    useSummaryStore.getState().track("s1", "sj1");
    useSummaryStore.getState().reset();
    finish(info({ status: JobStatus.JobCompleted }));
    await settle();
    expect(useSummaryStore.getState().byScene).toEqual({});
    StudioService.GetJob.mockResolvedValue(info());
    useSummaryStore.getState().track("s2", "sj2");
    useSummaryStore.getState().clear("s2");
    expect(useSummaryStore.getState().byScene).toEqual({});
  });

  it("unsubscribes its listeners", () => {
    expect(listenerCount(EVENTS.pipelineStage)).toBe(1);
    off();
    expect(listenerCount(EVENTS.pipelineStage)).toBe(0);
    expect(listenerCount(EVENTS.pipelineError)).toBe(0);
  });
});
