import { Stack, Typography } from "@mui/material";
import { NodeType } from "../../lib/backend";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { findNode } from "../navigator/treeOps";
import { TYPE_LABEL } from "../navigator/labels";
import { SceneInspector } from "./SceneInspector";

/** Right panel of the Manuscript view: the scene open in the editor, or the act/chapter selected. */
export function Inspector() {
  const selectedId = useTreeStore((s) => s.selectedId);
  const tree = useTreeStore((s) => s.tree);
  const sceneId = useSceneStore((s) => s.sceneId);

  const selected = selectedId ? findNode(tree, selectedId) : null;
  if (selected && selected.type !== NodeType.NodeScene) {
    return (
      <Stack sx={{ p: 2 }} spacing={1.5}>
        <Typography variant="overline" color="text.secondary" component="p">
          {TYPE_LABEL[selected.type]}
        </Typography>
        <Typography variant="subtitle1" component="h2">
          {selected.title}
        </Typography>
        <Typography variant="subtitle2" component="h3">
          Riassunto
        </Typography>
        {selected.summary ? (
          <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
            {selected.summary}
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Nessun riassunto. Lo produrrà il Summarizer quando le scene saranno approvate; non si
            modifica a mano.
          </Typography>
        )}
      </Stack>
    );
  }

  if (!sceneId) {
    return (
      <Stack sx={{ p: 2 }} spacing={1}>
        <Typography variant="subtitle2" component="h2">
          Inspector
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Seleziona una scena per vedere beat, stato e schede della Story Bible.
        </Typography>
      </Stack>
    );
  }
  return <SceneInspector />;
}
