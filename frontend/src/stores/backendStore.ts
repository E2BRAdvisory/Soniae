import { create } from "zustand";
import { PingService } from "../bindings/github.com/efremropelato/soniae/internal/services";
import type { PingResult } from "../bindings/github.com/efremropelato/soniae/internal/services";

type BackendStatus = "idle" | "loading" | "ready" | "error";

interface BackendState {
  status: BackendStatus;
  info: PingResult | null;
  error: string | null;
  /** Calls PingService.Ping to check that the Go backend answers. */
  ping: () => Promise<void>;
}

export const useBackendStore = create<BackendState>()((set) => ({
  status: "idle",
  info: null,
  error: null,
  ping: async () => {
    set({ status: "loading", error: null });
    try {
      const info = await PingService.Ping();
      set({ status: "ready", info });
    } catch (err) {
      set({ status: "error", error: err instanceof Error ? err.message : String(err) });
    }
  },
}));
