import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ping = vi.fn();
vi.mock("../bindings/github.com/efremropelato/soniae/internal/services", () => ({
  PingService: { Ping: () => ping() },
}));

import { App } from "./App";
import { useBackendStore } from "../stores/backendStore";

describe("App", () => {
  beforeEach(() => {
    ping.mockReset();
    useBackendStore.setState({ status: "idle", info: null, error: null });
  });

  it("shows backend info returned by PingService.Ping", async () => {
    ping.mockResolvedValue({
      app: "Soniae",
      version: "0.1.0",
      goVersion: "go1.27.4",
      platform: "darwin/arm64",
      time: "2026-11-28T12:00:00Z",
    });

    render(<App />);

    expect(await screen.findByText(/Backend pronto: Soniae 0\.1\.0/)).toBeInTheDocument();
    expect(ping).toHaveBeenCalled();
  });

  it("shows the error and retries", async () => {
    ping.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({
      app: "Soniae",
      version: "0.1.0",
      goVersion: "go1.27.4",
      platform: "darwin/arm64",
      time: "2026-11-28T12:00:00Z",
    });

    render(<App />);

    expect(await screen.findByText(/Backend non raggiungibile: boom/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    await waitFor(() => expect(screen.getByText(/Backend pronto/)).toBeInTheDocument());
  });
});
