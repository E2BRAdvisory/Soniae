import { useEffect } from "react";
import { startPipelineListeners, usePipelineStore } from "../stores/pipelineStore";
import { useReviewerStore } from "../stores/reviewerStore";
import { useSceneStore } from "../stores/sceneStore";
import { startSummaryListeners, useSummaryStore } from "../stores/summaryStore";
import { useUiStore } from "../stores/uiStore";

/**
 * Subscribes the workspace to the pipeline events (once) and wires
 * Ctrl/Cmd+Enter to «Genera». The workspace is rebuilt for every project: its
 * cleanup drops the subscriptions and the state of the jobs, reports and
 * summaries, so chunks of an old job can never reach the new project.
 */
export function usePipelineEvents(): void {
  useEffect(() => {
    const offPipeline = startPipelineListeners();
    const offSummary = startSummaryListeners();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.isComposing || useUiStore.getState().view !== "manuscript") return;
      const scene = useSceneStore.getState();
      if (!scene.sceneId) return;
      e.preventDefault();
      // An unresolved proposal is replaced only from its own «Rigenera» button.
      const status = usePipelineStore.getState().byScene[scene.sceneId]?.status;
      if (status === "completed") return;
      void usePipelineStore.getState().generate();
    };
    // Capture: the editor (ProseMirror) also binds Mod-Enter.
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      offPipeline();
      offSummary();
      usePipelineStore.getState().reset();
      useReviewerStore.getState().reset();
      useSummaryStore.getState().reset();
    };
  }, []);
}
