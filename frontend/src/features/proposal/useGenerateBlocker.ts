import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";

/** Why «Genera» is disabled right now, or null when it can start. */
export function useGenerateBlocker(): string | null {
  const sceneId = useSceneStore((s) => s.sceneId);
  const ready = useSceneStore((s) => s.loadStatus === "ready");
  const beatEmpty = useSceneStore((s) => s.beatEmpty);
  const conflict = useSceneStore((s) => s.conflict !== null);
  const job = usePipelineStore((s) => (sceneId ? s.byScene[sceneId] : undefined));
  if (!sceneId || !ready) return "Apri una scena per generare.";
  if (job?.status === "completed" && !job.staleBase) {
    return "Accetta o scarta la proposta in corso, oppure usa «Rigenera».";
  }
  if (beatEmpty) return "Scrivi prima il beat nell'Inspector: guida la generazione.";
  if (conflict) return "Risolvi prima il conflitto della bozza.";
  return null;
}
