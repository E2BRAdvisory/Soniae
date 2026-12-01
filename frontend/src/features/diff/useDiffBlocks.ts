import { useEffect, useState } from "react";
import { diffBlocks, type DiffBlock } from "../../lib/diff";

export const DIFF_FAILED_TEXT = "Non sono riuscito a preparare il confronto dei testi.";

export type DiffBlocksState =
  | { status: "loading"; blocks: null; error: null }
  | { status: "ready"; blocks: DiffBlock[]; error: null }
  | { status: "error"; blocks: null; error: string };

interface Result {
  base: string;
  other: string;
  blocks: DiffBlock[] | null;
}

const LOADING: DiffBlocksState = { status: "loading", blocks: null, error: null };

/**
 * Blocks that differ between two texts. Both sides are canonicalized first (ADR 0003: the
 * same Markdown form the editor writes, so a different serialization never shows as an
 * edit); Milkdown is loaded on first use. A null side means «not read yet» (loading).
 * An answer for texts that are no longer the current ones is dropped.
 */
export function useDiffBlocks(baseMd: string | null, otherMd: string | null): DiffBlocksState {
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (baseMd === null || otherMd === null) return;
    let cancelled = false;
    void (async () => {
      const blocks = await (async (): Promise<DiffBlock[] | null> => {
        try {
          const { canonicalize } = await import("../../lib/canonicalize");
          const [a, b] = await Promise.all([canonicalize(baseMd), canonicalize(otherMd)]);
          return diffBlocks(a, b);
        } catch {
          return null;
        }
      })();
      if (!cancelled) setResult({ base: baseMd, other: otherMd, blocks });
    })();
    return () => {
      cancelled = true;
    };
  }, [baseMd, otherMd]);

  if (baseMd === null || otherMd === null) return LOADING;
  if (!result || result.base !== baseMd || result.other !== otherMd) return LOADING;
  if (!result.blocks) return { status: "error", blocks: null, error: DIFF_FAILED_TEXT };
  return { status: "ready", blocks: result.blocks, error: null };
}
