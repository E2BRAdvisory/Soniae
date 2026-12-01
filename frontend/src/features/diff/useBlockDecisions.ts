import { useCallback, useMemo, useState } from "react";
import { mergeBlocks, type Decisions, type DiffBlock } from "../../lib/diff";

const NONE: Decisions = {};

interface Stored {
  blocks: DiffBlock[] | null;
  map: Record<number, boolean>;
}

/**
 * Accept/reject choices of the author per block. Everything is accepted until the author
 * says otherwise (the text is an AI proposal to review); the choices belong to one
 * diff and are dropped as soon as the blocks change.
 */
export function useBlockDecisions(blocks: DiffBlock[] | null) {
  const [stored, setStored] = useState<Stored>({ blocks, map: {} });
  const decisions: Decisions = stored.blocks === blocks ? stored.map : NONE;

  const decide = useCallback(
    (index: number, accept: boolean) =>
      setStored((prev) => ({
        blocks,
        map: { ...(prev.blocks === blocks ? prev.map : {}), [index]: accept },
      })),
    [blocks],
  );

  const decideAll = useCallback(
    (accept: boolean) => {
      const map: Record<number, boolean> = {};
      blocks?.forEach((b, i) => {
        if (b.kind !== "equal") map[i] = accept;
      });
      setStored({ blocks, map });
    },
    [blocks],
  );

  const merged = useMemo(() => (blocks ? mergeBlocks(blocks, decisions) : ""), [blocks, decisions]);

  const { total, accepted } = useMemo(() => {
    let t = 0;
    let a = 0;
    blocks?.forEach((b, i) => {
      if (b.kind === "equal") return;
      t++;
      if (decisions[i] ?? true) a++;
    });
    return { total: t, accepted: a };
  }, [blocks, decisions]);

  return { decisions, decide, decideAll, merged, total, accepted };
}
