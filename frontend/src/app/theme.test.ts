import { describe, expect, it } from "vitest";
import { SCHEME_PALETTES } from "./theme";

function luminance(hex: string): number {
  const v = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(v.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("theme palette", () => {
  for (const mode of ["light", "dark"] as const) {
    const p = SCHEME_PALETTES[mode];
    const backgrounds = { default: p.background.default, paper: p.background.paper };

    for (const [bgName, bg] of Object.entries(backgrounds)) {
      const texts = {
        "text.primary": p.text.primary,
        "text.secondary": p.text.secondary,
        "primary.main": p.primary.main,
        "secondary.main": p.secondary.main,
        "error.main": p.error.main,
        "warning.main": p.warning.main,
        "success.main": p.success.main,
        "info.main": p.info.main,
      };
      for (const [name, fg] of Object.entries(texts)) {
        it(`${mode}: ${name} on background.${bgName} reaches 4.5:1`, () => {
          expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }

    for (const key of ["primary", "secondary"] as const) {
      it(`${mode}: ${key}.contrastText on ${key}.main reaches 4.5:1`, () => {
        expect(contrast(p[key].contrastText, p[key].main)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("uses the brand backgrounds", () => {
    expect(SCHEME_PALETTES.light.background.default).toBe("#FAF9F6");
    expect(SCHEME_PALETTES.dark.background.default).toBe("#111C33");
  });
});
