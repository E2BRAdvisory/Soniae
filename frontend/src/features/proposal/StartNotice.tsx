import { Alert } from "@mui/material";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";

/** Why «Genera» did not start, for the open scene (empty beat, draft not saved...). */
export function StartNotice({ sx }: { sx?: object }) {
  const sceneId = useSceneStore((s) => s.sceneId);
  const notice = usePipelineStore((s) => s.startNotice);
  const clear = usePipelineStore((s) => s.clearStartNotice);
  if (!notice || notice.sceneId !== sceneId) return null;
  return (
    <Alert severity="warning" role="alert" onClose={clear} sx={sx}>
      {notice.text}
    </Alert>
  );
}
