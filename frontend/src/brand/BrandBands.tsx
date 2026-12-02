import { Box } from "@mui/material";
import { BRAND } from "./brand";

/**
 * The diagonal bands of the banner (assets/banner.jpeg) in a corner of the start
 * screen. Decorative: hidden from assistive technologies and from the pointer.
 */
export function BrandBands() {
  return (
    <Box
      component="svg"
      viewBox="0 0 400 400"
      aria-hidden
      focusable="false"
      sx={(t) => ({
        position: "absolute",
        right: 0,
        bottom: 0,
        width: "min(48vw, 520px)",
        height: "auto",
        pointerEvents: "none",
        opacity: 0.55,
        ...t.applyStyles("dark", { opacity: 0.85 }),
      })}
    >
      <g fill="none" strokeLinecap="round">
        <path d="M150 470 L420 70" stroke={BRAND.amber} strokeWidth="64" opacity="0.7" />
        <path d="M240 480 L470 140" stroke={BRAND.coral} strokeWidth="64" opacity="0.7" />
        <path d="M80 470 L230 250" stroke={BRAND.peach} strokeWidth="40" opacity="0.8" />
      </g>
    </Box>
  );
}
