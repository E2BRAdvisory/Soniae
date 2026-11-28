import { describe, expect, it } from "vitest";
import { estimateTokens, stageLabel, throughputText, tokensPerSecond } from "./format";

describe("throughput", () => {
  it("estimates tokens as characters / 3.5", () => {
    expect(estimateTokens(350)).toBe(100);
    expect(tokensPerSecond(350, 1000, 3000)).toBeCloseTo(50);
  });

  it("is unknown before the first chunk or without elapsed time", () => {
    expect(tokensPerSecond(100, null, 5000)).toBeNull();
    expect(tokensPerSecond(100, 5000, 5000)).toBeNull();
    expect(throughputText({ status: "running", firstChunkAt: null, finishedAt: null }, 0, 1)).toBe(
      "",
    );
  });

  it("is live while running and a total at the end", () => {
    expect(
      throughputText({ status: "running", firstChunkAt: 0, finishedAt: null }, 700, 4000),
    ).toBe("≈ 50 token/s");
    expect(
      throughputText({ status: "completed", firstChunkAt: 0, finishedAt: 4000 }, 700, 99999),
    ).toBe("≈ 200 token in 4,0 s (≈ 50 token/s)");
  });
});

describe("stageLabel", () => {
  it("names the stages in Italian", () => {
    expect(stageLabel({ status: "running", stage: "assembling" })).toBe(
      "Preparazione del contesto",
    );
    expect(stageLabel({ status: "running", stage: "writing" })).toBe("Scrittura");
    expect(stageLabel({ status: "completed", stage: "completed" })).toBe("Completato");
    expect(stageLabel({ status: "starting", stage: "" })).toBe("Avvio della generazione");
  });
});
