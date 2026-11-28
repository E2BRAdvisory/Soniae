import { create } from "zustand";
import { computeStats, type TextStats } from "../lib/stats";

/** Delay between the last keystroke and the statistics recomputation. */
export const STATS_DEBOUNCE_MS = 250;

interface StatsState extends TextStats {
  /** Recomputes after a short pause: typing never pays for a full count. */
  schedule: (md: string) => void;
  /** Recomputes now (scene load). */
  update: (md: string) => void;
  reset: () => void;
}

const EMPTY: TextStats = { words: 0, chars: 0, minutes: 0 };
let timer: ReturnType<typeof setTimeout> | null = null;

function clear() {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

export const useStatsStore = create<StatsState>()((set) => ({
  ...EMPTY,
  schedule: (md) => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      set(computeStats(md));
    }, STATS_DEBOUNCE_MS);
  },
  update: (md) => {
    clear();
    set(computeStats(md));
  },
  reset: () => {
    clear();
    set(EMPTY);
  },
}));
