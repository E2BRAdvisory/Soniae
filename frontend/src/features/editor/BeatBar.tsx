import { useMemo } from "react";
import { Box, Chip, Stack, Typography } from "@mui/material";
import { openBibleEntry } from "../../app/viewActions";
import { useBibleStore } from "../../stores/bibleStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { GenerateButton } from "../proposal/GenerateButton";
import { ReviewButton } from "../proposal/ReviewButton";
import { sceneNumber } from "../navigator/treeOps";

/**
 * Beat bar above the editor (wireframe, ADR 0017): «BEAT SCENA a.b», the beat, the
 * Story Bible entries tagged on the scene (they open the entry), «Genera» / Stop and
 * «Write + Review» with the Auto-Refine option (M5).
 *
 * It subscribes to metadata only (beat, tags, tree): the streamed text never re-renders it.
 */
export function BeatBar() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const beat = useSceneStore((s) => s.node?.beatPrompt ?? "");
  const bibleIds = useSceneStore((s) => s.bibleIds);
  const tree = useTreeStore((s) => s.tree);
  const entries = useBibleStore((s) => s.entries);

  const number = useMemo(() => (sceneId ? sceneNumber(tree, sceneId) : null), [tree, sceneId]);
  const tags = useMemo(
    () =>
      bibleIds.flatMap((id) => {
        const entry = entries.find((e) => e.id === id);
        return entry ? [entry] : [];
      }),
    [bibleIds, entries],
  );
  const heading = number ? `BEAT SCENA ${number.chapter}.${number.scene}` : "BEAT SCENA";

  return (
    <Box
      component="section"
      aria-label="Beat della scena"
      sx={{ px: 2, py: 1, bgcolor: "action.hover", borderBottom: 1, borderColor: "divider" }}
    >
      <Stack direction="row" spacing={2} sx={{ alignItems: "flex-start" }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="overline"
            component="h3"
            color="text.secondary"
            sx={{ lineHeight: 1.6 }}
          >
            {heading}
          </Typography>
          <Typography
            variant="body2"
            color={beat.trim() ? "text.primary" : "text.secondary"}
            sx={{
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflow: "hidden",
              overflowWrap: "anywhere",
            }}
            title={beat.trim() || undefined}
          >
            {beat.trim() || "Nessun beat: scrivilo nell'Inspector per poter generare."}
          </Typography>
          {tags.length > 0 && (
            <Stack
              direction="row"
              component="ul"
              aria-label="Schede collegate"
              sx={{ gap: 0.5, flexWrap: "wrap", listStyle: "none", m: 0, mt: 0.75, p: 0 }}
            >
              {tags.map((entry) => (
                <li key={entry.id}>
                  <Chip
                    size="small"
                    label={entry.name}
                    clickable
                    onClick={() => void openBibleEntry(entry.id)}
                    aria-label={`Apri la scheda ${entry.name}`}
                  />
                </li>
              ))}
            </Stack>
          )}
        </Box>
        <Stack direction="row" spacing={1} sx={{ flexShrink: 0, alignItems: "center" }}>
          <GenerateButton />
          <ReviewButton />
        </Stack>
      </Stack>
    </Box>
  );
}
