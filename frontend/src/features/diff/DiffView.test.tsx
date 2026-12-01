import { describe, expect, it } from "vitest";
import { useMemo } from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { diffBlocks } from "../../lib/diff";
import { DiffView, type DiffMode } from "./DiffView";
import { useBlockDecisions } from "./useBlockDecisions";

const BASE = "Uno.\n\nL'amico parte.\n\nSolo mio.\n\nTre.";
const OTHER = "Uno.\n\nL'amica parte.\n\nTre.\n\nSolo AI.";

function Harness({
  base = BASE,
  other = OTHER,
  readOnly = false,
  mode,
}: {
  base?: string;
  other?: string;
  readOnly?: boolean;
  mode?: DiffMode;
}) {
  const blocks = useMemo(() => diffBlocks(base, other), [base, other]);
  const sel = useBlockDecisions(blocks);
  return (
    <>
      <DiffView
        blocks={blocks}
        baseLabel="Il tuo testo"
        otherLabel="Proposta AI"
        readOnly={readOnly}
        defaultMode={mode}
        decisions={sel.decisions}
        onDecide={sel.decide}
        onDecideAll={sel.decideAll}
      />
      <pre data-testid="merged">{sel.merged}</pre>
    </>
  );
}

const merged = () => screen.getByTestId("merged").textContent;
const summary = () => screen.getByRole("status");

describe("DiffView", () => {
  it("accepts every change by default: the merge is the other text", () => {
    render(<Harness />);
    expect(merged()).toBe(OTHER);
    expect(summary()).toHaveTextContent("3 di 3 modifiche accettate.");
    expect(screen.getByRole("group", { name: "Modifica 1 di 3: modificato" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Modifica 2 di 3: rimosso" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Modifica 3 di 3: aggiunto" })).toBeInTheDocument();
  });

  it("rejecting a block keeps the base side of that block only", async () => {
    const u = userEvent.setup();
    render(<Harness />);
    await u.click(screen.getByRole("button", { name: "Rifiuta la modifica 1" }));
    expect(merged()).toBe("Uno.\n\nL'amico parte.\n\nTre.\n\nSolo AI.");
    expect(summary()).toHaveTextContent("2 di 3 modifiche accettate.");
    expect(screen.getByRole("button", { name: "Rifiuta la modifica 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Rejecting a removal brings the paragraph back; accepting again removes it.
    await u.click(screen.getByRole("button", { name: "Rifiuta la modifica 2" }));
    expect(merged()).toBe("Uno.\n\nL'amico parte.\n\nSolo mio.\n\nTre.\n\nSolo AI.");
    await u.click(screen.getByRole("button", { name: "Accetta la modifica 1" }));
    await u.click(screen.getByRole("button", { name: "Accetta la modifica 2" }));
    expect(merged()).toBe(OTHER);
  });

  it("«Rifiuta tutto» gives the base text and «Accetta tutto» the other", async () => {
    const u = userEvent.setup();
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Accetta tutto" })).toBeDisabled();
    await u.click(screen.getByRole("button", { name: "Rifiuta tutto" }));
    expect(merged()).toBe(BASE);
    expect(summary()).toHaveTextContent("0 di 3 modifiche accettate.");
    expect(screen.getByRole("button", { name: "Rifiuta tutto" })).toBeDisabled();
    await u.click(screen.getByRole("button", { name: "Accetta tutto" }));
    expect(merged()).toBe(OTHER);
  });

  it("marks added and removed words, with a label for screen readers", () => {
    render(<Harness mode="inline" />);
    const group = screen.getByRole("group", { name: "Modifica 1 di 3: modificato" });
    const del = group.querySelector("del") as HTMLElement;
    const ins = group.querySelector("ins") as HTMLElement;
    expect(del).toHaveTextContent("[rimosso: amico]");
    expect(ins).toHaveTextContent("[aggiunto: amica]");
    // Not only color: strike-through and underline.
    expect(getComputedStyle(del).textDecorationLine).toContain("line-through");
    expect(getComputedStyle(ins).textDecorationLine).toContain("underline");
  });

  it("toggles between side-by-side and inline", async () => {
    const u = userEvent.setup();
    render(<Harness mode="side" />);
    expect(screen.getByText("Il tuo testo")).toBeInTheDocument();
    expect(screen.getByText("Proposta AI")).toBeInTheDocument();
    const group = screen.getByRole("group", { name: "Modifica 1 di 3: modificato" });
    // Side by side: the base column has the removed word, the other column the added one.
    expect(within(group).getAllByText("amico", { exact: false }).length).toBeGreaterThan(0);

    await u.click(screen.getByRole("button", { name: "In linea" }));
    expect(screen.queryByText("Il tuo testo")).not.toBeInTheDocument();
    expect(screen.getByText(/Barrato: solo in «Il tuo testo»/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "In linea" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("read-only: no decisions, only the comparison", () => {
    render(<Harness readOnly />);
    expect(screen.queryByRole("button", { name: /Accetta|Rifiuta/ })).not.toBeInTheDocument();
    expect(summary()).toHaveTextContent("3 blocchi diversi.");
    expect(screen.getByRole("group", { name: "Modifica 1 di 3: modificato" })).toBeInTheDocument();
  });

  it("says so when the texts are the same", () => {
    render(<Harness base="Uguale." other="Uguale." readOnly />);
    expect(summary()).toHaveTextContent("Nessuna differenza.");
    expect(screen.queryByRole("group", { name: /^Modifica/ })).not.toBeInTheDocument();
  });

  it("drops the decisions when the texts change", async () => {
    const u = userEvent.setup();
    const { rerender } = render(<Harness />);
    await u.click(screen.getByRole("button", { name: "Rifiuta tutto" }));
    expect(merged()).toBe(BASE);
    rerender(<Harness other={OTHER + " Ancora."} />);
    expect(summary()).toHaveTextContent("3 di 3");
  });
});
