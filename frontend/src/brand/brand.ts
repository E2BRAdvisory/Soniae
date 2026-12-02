/**
 * Soniae visual identity (docs/brand, ADR 0020). The five brand colors are the
 * only source for the theme (app/theme.ts) and the mark (SoniaeMark).
 */
export const BRAND = {
  navy: "#111C33",
  amber: "#E09F3E",
  coral: "#E06D53",
  peach: "#F9E8D9",
  parchment: "#FAF9F6",
} as const;

/** Darker amber and coral for text on the light backgrounds (amber and coral alone are below 4.5:1 there). */
export const BRAND_INK = {
  amber: "#8A5410",
  coral: "#A8432E",
} as const;

/** The payoffs stay in English: they are part of the mark. */
export const PAYOFF = "Stories, thoughtfully crafted.";
export const PAYOFF_EXTENDED = "Your stories, carefully crafted in their voice.";

export const FONT_SANS =
  '"Inter Variable", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
export const FONT_SERIF =
  '"Source Serif 4 Variable", Georgia, Cambria, "Times New Roman", Times, serif';
