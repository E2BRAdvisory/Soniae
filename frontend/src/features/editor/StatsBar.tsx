import { Typography } from "@mui/material";
import { useStatsStore } from "../../stores/statsStore";

const nf = new Intl.NumberFormat("it-IT");

/** Live statistics under the editor: words, characters (spaces included), reading time. */
export function StatsBar() {
  const words = useStatsStore((s) => s.words);
  const chars = useStatsStore((s) => s.chars);
  const minutes = useStatsStore((s) => s.minutes);
  return (
    <Typography variant="caption" color="text.secondary" aria-label="Statistiche del testo">
      {nf.format(words)} parole · {nf.format(chars)} battute · lettura{" "}
      {minutes > 0 ? `~${minutes} min` : "–"}
    </Typography>
  );
}
