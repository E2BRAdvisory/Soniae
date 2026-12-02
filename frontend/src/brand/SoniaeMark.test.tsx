import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SoniaeMark } from "./SoniaeMark";

describe("SoniaeMark", () => {
  it("is decorative without a title", () => {
    const { container } = render(<SoniaeMark />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("has an accessible name with a title", () => {
    render(<SoniaeMark title="Soniae" />);
    expect(screen.getByRole("img", { name: "Soniae" })).toBeInTheDocument();
  });

  it("gives each instance its own mask", () => {
    const { container } = render(
      <>
        <SoniaeMark />
        <SoniaeMark />
      </>,
    );
    const ids = [...container.querySelectorAll("mask")].map((m) => m.id);
    expect(new Set(ids).size).toBe(2);
  });

  it("paints the mono variant in currentColor", () => {
    const { container } = render(<SoniaeMark variant="mono" />);
    const fills = [...container.querySelectorAll("path[fill]")].map((p) => p.getAttribute("fill"));
    expect(fills.every((f) => f === "currentColor")).toBe(true);
  });
});
