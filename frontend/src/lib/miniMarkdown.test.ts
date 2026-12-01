import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "./miniMarkdown";

describe("parseInline", () => {
  it("reads emphasis, strong, code and escapes", () => {
    expect(parseInline("a *b* **c** `d` \\*e")).toEqual([
      { t: "text", v: "a " },
      { t: "em", c: [{ t: "text", v: "b" }] },
      { t: "text", v: " " },
      { t: "strong", c: [{ t: "text", v: "c" }] },
      { t: "text", v: " " },
      { t: "code", v: "d" },
      { t: "text", v: " *e" },
    ]);
  });

  it("does not treat snake_case as emphasis and keeps link text only", () => {
    expect(parseInline("a_b_c [qui](http://x.test)")).toEqual([
      { t: "text", v: "a_b_c " },
      { t: "text", v: "qui" },
    ]);
  });

  it("leaves unmatched markers as text", () => {
    expect(parseInline("2 * 3 e **aperto")).toEqual([{ t: "text", v: "2 * 3 e **aperto" }]);
  });
});

describe("parseBlocks", () => {
  it("splits paragraphs, headings, quotes, lists and rules", () => {
    const blocks = parseBlocks(
      [
        "# Titolo",
        "",
        "riga uno",
        "riga due",
        "",
        "> citato",
        "> ancora",
        "",
        "- a",
        "- b",
        "",
        "1. x",
        "2. y",
        "",
        "---",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.t)).toEqual(["h", "p", "quote", "ul", "ol", "hr"]);
    expect(blocks[1]).toEqual({ t: "p", c: [{ t: "text", v: "riga uno riga due" }] });
    expect(blocks[3]).toMatchObject({ items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] });
  });

  it("handles CRLF and empty input", () => {
    expect(parseBlocks("")).toEqual([]);
    expect(parseBlocks("a\r\n\r\nb")).toHaveLength(2);
  });
});

// CPU time of this process, not wall time: parallel test workers compete for the cores and
// would make a wall-clock budget flaky. A quadratic parser would still cost seconds.
const cpuNow = (): number => {
  const proc = (globalThis as { process?: { cpuUsage?: () => { user: number; system: number } } })
    .process;
  if (!proc?.cpuUsage) return performance.now();
  const u = proc.cpuUsage();
  return (u.user + u.system) / 1000;
};

describe("performance on pathological text", () => {
  const N = 60_000;
  const cases: Record<string, string> = {
    "unclosed stars": "*".repeat(N),
    "unclosed star openers": "*a ".repeat(N / 3),
    "unclosed double stars": "**a ".repeat(N / 4),
    "unclosed underscores": "_a ".repeat(N / 3),
    "unclosed double underscores": "__a ".repeat(N / 4),
    "unclosed backticks": "`a ".repeat(N / 3),
    "unclosed brackets": "[".repeat(N) + "]",
    "empty link targets": "](".repeat(N / 2),
    "link starts": "[a](".repeat(N / 4),
    "stars with long prose": "*" + "parola ".repeat(N / 7),
  };
  for (const [name, text] of Object.entries(cases)) {
    it(`parses ${name} (60k characters) in under 50 ms`, () => {
      const t0 = cpuNow();
      const blocks = parseBlocks(text);
      const ms = cpuNow() - t0;
      expect(blocks.length).toBeGreaterThan(0);
      expect(ms).toBeLessThan(50);
    });
  }

  it("still reads nested emphasis inside strong", () => {
    expect(parseInline("**a *b* c**")).toEqual([
      {
        t: "strong",
        c: [
          { t: "text", v: "a " },
          { t: "em", c: [{ t: "text", v: "b" }] },
          { t: "text", v: " c" },
        ],
      },
    ]);
  });

  it("reads a long paragraph with emphasis at both ends", () => {
    const body = "parola ".repeat(5000);
    const out = parseInline(`*inizio* ${body}**fine**`);
    expect(out[0]).toEqual({ t: "em", c: [{ t: "text", v: "inizio" }] });
    expect(out.at(-1)).toEqual({ t: "strong", c: [{ t: "text", v: "fine" }] });
  });
});
