import interLatin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
import interLatinExt from "@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?url";
import serifLatin from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-normal.woff2?url";
import serifLatinExt from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-ext-wght-normal.woff2?url";
import serifItalicLatin from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-wght-italic.woff2?url";
import serifItalicLatinExt from "@fontsource-variable/source-serif-4/files/source-serif-4-latin-ext-wght-italic.woff2?url";

// Same unicode ranges as @fontsource: only Latin and Latin Extended are bundled,
// enough for Italian and the other Western languages. Other scripts fall back
// to the system fonts of FONT_SANS and FONT_SERIF.
const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
const LATIN_EXT =
  "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF";

function face(family: string, style: string, weight: string, url: string, range: string) {
  return {
    fontFamily: family,
    fontStyle: style,
    fontWeight: weight,
    fontDisplay: "swap",
    src: `url(${url}) format("woff2")`,
    unicodeRange: range,
  };
}

/** @font-face rules of the bundled fonts (OFL), for MuiCssBaseline: no network, same look on every OS. */
export const FONT_FACES = [
  face("Inter Variable", "normal", "100 900", interLatin, LATIN),
  face("Inter Variable", "normal", "100 900", interLatinExt, LATIN_EXT),
  face("Source Serif 4 Variable", "normal", "200 900", serifLatin, LATIN),
  face("Source Serif 4 Variable", "normal", "200 900", serifLatinExt, LATIN_EXT),
  face("Source Serif 4 Variable", "italic", "200 900", serifItalicLatin, LATIN),
  face("Source Serif 4 Variable", "italic", "200 900", serifItalicLatinExt, LATIN_EXT),
];
