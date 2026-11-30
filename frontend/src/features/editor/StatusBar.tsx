import { useEffect, useMemo, useState } from "react";
import { Box, Typography } from "@mui/material";
import { EVENTS, onEvent } from "../../lib/events";
import { savedAgo } from "../../lib/format";
import { useMatrixStore } from "../../stores/matrixStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useStatsStore } from "../../stores/statsStore";
import { useTreeStore } from "../../stores/treeStore";
import { totalWordCount } from "../navigator/treeOps";

const nf = new Intl.NumberFormat("it-IT");

/**
 * «Salvato Xs fa». Only the saved state is told here: saving, unsaved changes and errors are
 * announced by the indicator of the editor header. The one-second timer lives here, so only this
 * small piece re-renders.
 */
function SaveIndicator() {
  const status = useSceneStore((s) => s.saveStatus);
  const savedAt = useSceneStore((s) => s.savedAt);
  const sceneId = useSceneStore((s) => s.sceneId);
  const [now, setNow] = useState(() => Date.now());
  const ticking = status === "saved" && savedAt !== null;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking, savedAt]);
  if (!sceneId || status !== "saved") return null;
  return (
    <Typography variant="caption" color="text.secondary" aria-label="Ultimo salvataggio">
      {savedAt !== null ? `Salvato ${savedAgo(now - savedAt)}` : "Salvato"}
    </Typography>
  );
}

function modelOf(profile: { model: string } | undefined, providerName: string | undefined): string {
  if (!profile || profile.model === "") return "non configurato";
  return providerName ? `${profile.model} (${providerName})` : profile.model;
}

/**
 * Status bar at the bottom of the Main Studio (ADR 0017, replaces the old StatsBar): words of
 * the scene and of the book, live statistics, the Writer and Reviewer models and «Salvato Xs fa».
 * The roles live in the backend: they are read again on soniae:config:changed, since the Model
 * Matrix is another window.
 */
export function StatusBar() {
  const words = useStatsStore((s) => s.words);
  const chars = useStatsStore((s) => s.chars);
  const minutes = useStatsStore((s) => s.minutes);
  const sceneId = useSceneStore((s) => s.sceneId);
  const tree = useTreeStore((s) => s.tree);
  const matrix = useMatrixStore((s) => s.matrix);
  const providers = useMatrixStore((s) => s.providers);
  const matrixError = useMatrixStore((s) => s.error);
  const book = useMemo(() => totalWordCount(tree), [tree]);

  useEffect(() => {
    const load = () => void useMatrixStore.getState().load();
    load();
    return onEvent(EVENTS.configChanged, load);
  }, []);

  const providerName = (id: string | undefined) => providers.find((p) => p.id === id)?.name;
  return (
    <Box
      component="footer"
      aria-label="Barra di stato"
      sx={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 2,
        rowGap: 0.25,
        px: 2,
        py: 0.5,
        borderTop: 1,
        borderColor: "divider",
        bgcolor: "background.paper",
      }}
    >
      {sceneId && (
        <Typography variant="caption" color="text.secondary" aria-label="Statistiche del testo">
          {nf.format(words)} parole · {nf.format(chars)} battute · lettura{" "}
          {minutes > 0 ? `~${minutes} min` : "–"}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" aria-label="Parole del libro">
        Libro: {nf.format(book)} parole
      </Typography>
      <Typography
        variant="caption"
        color={matrixError && !matrix ? "error" : "text.secondary"}
        aria-label="Modelli dei ruoli"
        sx={{ flex: 1, minWidth: 0 }}
      >
        {matrix
          ? `Writer: ${modelOf(matrix.writer, providerName(matrix.writer.providerId))} · Reviewer: ${modelOf(matrix.reviewer, providerName(matrix.reviewer.providerId))}`
          : matrixError
            ? "Modelli non disponibili"
            : "Modelli…"}
      </Typography>
      <SaveIndicator />
    </Box>
  );
}
