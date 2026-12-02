import { useId } from "react";
import { Box, type SxProps, type Theme } from "@mui/material";
import { BRAND } from "./brand";

export type MarkVariant = "color" | "reverse" | "mono" | "auto";

interface Colors {
  leftPage: string;
  rightPage: string;
  leftBracket: string;
  rightBracket: string;
  leftNib: string;
  rightNib: string;
}

const all = (c: string): Colors => ({
  leftPage: c,
  rightPage: c,
  leftBracket: c,
  rightBracket: c,
  leftNib: c,
  rightNib: c,
});

const COLOR: Colors = {
  leftPage: BRAND.navy,
  rightPage: BRAND.amber,
  leftBracket: BRAND.navy,
  rightBracket: BRAND.coral,
  leftNib: BRAND.amber,
  rightNib: BRAND.coral,
};

const REVERSE: Colors = {
  leftPage: BRAND.parchment,
  rightPage: BRAND.amber,
  leftBracket: BRAND.peach,
  rightBracket: BRAND.coral,
  leftNib: BRAND.amber,
  rightNib: BRAND.peach,
};

interface Props {
  /** Edge of the square, in px. */
  size?: number;
  /** color for light backgrounds, reverse for navy ones, mono in currentColor, auto follows the theme mode. */
  variant?: MarkVariant;
  /** Accessible name; without it the mark is decorative (aria-hidden). */
  title?: string;
  sx?: SxProps<Theme>;
}

/**
 * The Soniae pictogram (docs/brand/soniae-mark.svg): open book, pen nib and the
 * Writer ↔ Reviewer bracket. Inline SVG: no request and no cost at startup.
 */
export function SoniaeMark({ size = 32, variant = "auto", title, sx }: Props) {
  const id = useId().replace(/:/g, "");
  const render = (c: Colors) => (
    <>
      <defs>
        <mask id={`${id}-cut`} maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
          <rect width="1024" height="1024" fill="#fff" />
          <circle cx="512" cy="728" r="25" fill="#000" />
          <rect x="505" y="728" width="14" height="170" fill="#000" />
        </mask>
      </defs>
      <g strokeLinejoin="round" strokeWidth="36">
        <path
          className="soniae-lp"
          d="M290 190 Q392 196 486 262 V612 L290 540 Z"
          fill={c.leftPage}
          stroke={c.leftPage}
        />
        <path
          d="M734 190 Q632 196 538 262 V612 L734 540 Z"
          fill={c.rightPage}
          stroke={c.rightPage}
        />
      </g>
      <g fill="none" strokeWidth="64" strokeLinejoin="round">
        <path
          className="soniae-lb"
          d="M206 336 V690 Q206 772 288 772 H424"
          stroke={c.leftBracket}
        />
        <path d="M818 336 V690 Q818 772 736 772 H600" stroke={c.rightBracket} />
      </g>
      <g mask={`url(#${id}-cut)`} strokeLinejoin="round" strokeWidth="16">
        <path d="M512 638 L424 698 L464 794 L512 888 Z" fill={c.leftNib} stroke={c.leftNib} />
        <path d="M512 638 L600 698 L560 794 L512 888 Z" fill={c.rightNib} stroke={c.rightNib} />
      </g>
    </>
  );
  const colors = variant === "mono" ? all("currentColor") : variant === "reverse" ? REVERSE : COLOR;
  return (
    <Box
      component="svg"
      viewBox="150 150 724 760"
      width={size}
      height={size}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
      data-variant={variant}
      sx={[
        { flexShrink: 0, display: "block" },
        // auto: the color version; in dark mode the navy parts take the reverse colors
        // (CSS wins over the presentation attributes).
        variant === "auto" &&
          ((t: Theme) =>
            t.applyStyles("dark", {
              "& .soniae-lp": { fill: BRAND.parchment, stroke: BRAND.parchment },
              "& .soniae-lb": { stroke: BRAND.peach },
            })),
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {title && <title>{title}</title>}
      {render(colors)}
    </Box>
  );
}
