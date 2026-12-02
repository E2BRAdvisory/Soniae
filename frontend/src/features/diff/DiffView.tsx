/**
 * Side-by-side or inline diff of two texts, by paragraph and by word (FR-04, ADR 0007).
 * Controlled: the caller owns the blocks (lib/diff) and the author's decisions
 * (useBlockDecisions). With `readOnly` there are no decisions, only the comparison
 * (history of revisions). Added and removed words are told by color AND by underline or
 * strike-through, and by a hidden label for screen readers.
 */
import { memo, useMemo, useState, type ReactNode } from "react";
import { Box, Button, Stack, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import {
  countChanges,
  type BlockKind,
  type Change,
  type Decisions,
  type DiffBlock,
} from "../../lib/diff";

export type DiffMode = "side" | "inline";

const ADDED_BG = "rgba(46, 160, 67, 0.28)";
const REMOVED_BG = "rgba(248, 81, 73, 0.28)";
// Added and removed keep the usual green and red; the changed mark is the brand amber.
const CHANGED_BORDER = "rgba(224, 159, 62, 0.9)";

const hidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;

const KIND_LABEL: Record<BlockKind, string> = {
  equal: "invariato",
  changed: "modificato",
  added: "aggiunto",
  removed: "rimosso",
};

const textSx = {
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif',
  fontSize: 15,
  lineHeight: 1.65,
  m: 0,
} as const;

function Ins({ children }: { children: ReactNode }) {
  return (
    <Box component="ins" sx={{ bgcolor: ADDED_BG, textDecoration: "underline", borderRadius: 0.5 }}>
      <Box component="span" sx={hidden}>
        [aggiunto:{" "}
      </Box>
      {children}
      <Box component="span" sx={hidden}>
        ]
      </Box>
    </Box>
  );
}

function Del({ children }: { children: ReactNode }) {
  return (
    <Box
      component="del"
      sx={{ bgcolor: REMOVED_BG, textDecoration: "line-through", borderRadius: 0.5 }}
    >
      <Box component="span" sx={hidden}>
        [rimosso:{" "}
      </Box>
      {children}
      <Box component="span" sx={hidden}>
        ]
      </Box>
    </Box>
  );
}

/** Words of one side (the other side's words are skipped) or of both, in inline mode. */
function Words({ changes, side }: { changes: Change[]; side: "base" | "other" | "both" }) {
  return (
    <>
      {changes.map((c, i) => {
        if (c.added) return side === "base" ? null : <Ins key={i}>{c.value}</Ins>;
        if (c.removed) return side === "other" ? null : <Del key={i}>{c.value}</Del>;
        return <span key={i}>{c.value}</span>;
      })}
    </>
  );
}

/** The paragraph of one side of a block, with its highlights. */
function Paragraph({ block, side }: { block: DiffBlock; side: "base" | "other" | "both" }) {
  const text = side === "other" ? block.other : block.base;
  if (block.kind === "changed" && block.words) {
    return (
      <Typography component="p" sx={textSx}>
        <Words changes={block.words} side={side} />
      </Typography>
    );
  }
  if (block.kind === "added") {
    return (
      <Typography component="p" sx={textSx}>
        <Ins>{block.other}</Ins>
      </Typography>
    );
  }
  if (block.kind === "removed") {
    return (
      <Typography component="p" sx={textSx}>
        <Del>{block.base}</Del>
      </Typography>
    );
  }
  return (
    <Typography component="p" sx={textSx}>
      {text}
    </Typography>
  );
}

interface RowProps {
  block: DiffBlock;
  index: number;
  /** 1-based position among the blocks that changed; 0 for an equal block. */
  ordinal: number;
  total: number;
  mode: DiffMode;
  readOnly: boolean;
  accepted: boolean;
  onDecide?: (index: number, accept: boolean) => void;
}

const BlockRow = memo(function BlockRow({
  block,
  index,
  ordinal,
  total,
  mode,
  readOnly,
  accepted,
  onDecide,
}: RowProps) {
  if (block.kind === "equal") {
    return mode === "side" ? (
      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2, px: 1 }}>
        <Paragraph block={block} side="base" />
        <Paragraph block={block} side="other" />
      </Box>
    ) : (
      <Box sx={{ px: 1 }}>
        <Paragraph block={block} side="both" />
      </Box>
    );
  }

  const label = `Modifica ${ordinal} di ${total}: ${KIND_LABEL[block.kind]}`;
  // The side the author is not taking is dimmed.
  const dimBase = !readOnly && accepted;
  const dimOther = !readOnly && !accepted;
  return (
    <Box
      role="group"
      aria-label={label}
      sx={{
        borderLeft: 4,
        borderColor: readOnly || accepted ? CHANGED_BORDER : "divider",
        pl: 1,
        pr: 1,
        py: 0.5,
        borderRadius: 0.5,
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5, minHeight: 30 }}>
        <Typography variant="caption" color="text.secondary" sx={{ flex: 1 }}>
          {label}
          {!readOnly && (accepted ? " · accettata" : " · rifiutata")}
        </Typography>
        {!readOnly && onDecide && (
          <ToggleButtonGroup
            size="small"
            exclusive
            value={accepted ? "accept" : "reject"}
            aria-label={`Decisione sulla modifica ${ordinal}`}
            onChange={(_e, v: "accept" | "reject" | null) => {
              if (v !== null) onDecide(index, v === "accept");
            }}
          >
            <ToggleButton value="accept" aria-label={`Accetta la modifica ${ordinal}`}>
              Accetta
            </ToggleButton>
            <ToggleButton value="reject" aria-label={`Rifiuta la modifica ${ordinal}`}>
              Rifiuta
            </ToggleButton>
          </ToggleButtonGroup>
        )}
      </Stack>
      {mode === "side" ? (
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
          <Box sx={{ opacity: dimBase ? 0.55 : 1 }}>
            {block.kind === "added" ? (
              <Typography aria-hidden color="text.disabled" sx={textSx}>
                —
              </Typography>
            ) : (
              <Paragraph block={block} side="base" />
            )}
          </Box>
          <Box sx={{ opacity: dimOther ? 0.55 : 1 }}>
            {block.kind === "removed" ? (
              <Typography aria-hidden color="text.disabled" sx={textSx}>
                —
              </Typography>
            ) : (
              <Paragraph block={block} side="other" />
            )}
          </Box>
        </Box>
      ) : (
        <Paragraph block={block} side="both" />
      )}
    </Box>
  );
});

export interface DiffViewProps {
  blocks: DiffBlock[];
  baseLabel: string;
  otherLabel: string;
  /** Comparison only: no decisions, no buttons. */
  readOnly?: boolean;
  decisions?: Decisions;
  onDecide?: (index: number, accept: boolean) => void;
  onDecideAll?: (accept: boolean) => void;
  defaultMode?: DiffMode;
  /** Accessible name of the whole diff. */
  label?: string;
}

/** Diff of two texts by paragraph and by word, with per-block accept/reject. */
export function DiffView({
  blocks,
  baseLabel,
  otherLabel,
  readOnly = false,
  decisions,
  onDecide,
  onDecideAll,
  defaultMode = "side",
  label = "Differenze tra i testi",
}: DiffViewProps) {
  const [mode, setMode] = useState<DiffMode>(defaultMode);
  const total = useMemo(() => countChanges(blocks), [blocks]);
  const ordinals = useMemo(() => {
    let n = 0;
    return blocks.map((b) => (b.kind === "equal" ? 0 : ++n));
  }, [blocks]);
  const acceptedCount = useMemo(
    () => blocks.filter((b, i) => b.kind !== "equal" && (decisions?.[i] ?? true)).length,
    [blocks, decisions],
  );

  const summary = readOnly
    ? total === 0
      ? "Nessuna differenza."
      : total === 1
        ? "1 blocco diverso."
        : `${total} blocchi diversi.`
    : total === 0
      ? "Nessuna differenza: la proposta coincide con il tuo testo."
      : `${acceptedCount} di ${total} modifiche accettate.`;

  return (
    <Box component="section" aria-label={label}>
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5, mb: 1 }}
      >
        <ToggleButtonGroup
          size="small"
          exclusive
          value={mode}
          aria-label="Modalità di confronto"
          onChange={(_e, v: DiffMode | null) => {
            if (v) setMode(v);
          }}
        >
          <ToggleButton value="side">Affiancata</ToggleButton>
          <ToggleButton value="inline">In linea</ToggleButton>
        </ToggleButtonGroup>
        <Typography variant="body2" role="status" sx={{ flex: 1, minWidth: 120 }}>
          {summary}
        </Typography>
        {!readOnly && total > 0 && onDecideAll && (
          <>
            <Button
              size="small"
              onClick={() => onDecideAll(true)}
              disabled={acceptedCount === total}
            >
              Accetta tutto
            </Button>
            <Button size="small" onClick={() => onDecideAll(false)} disabled={acceptedCount === 0}>
              Rifiuta tutto
            </Button>
          </>
        )}
      </Stack>
      {mode === "side" && (
        <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2, px: 1, mb: 0.5 }}>
          <Typography variant="overline" color="text.secondary">
            {baseLabel}
          </Typography>
          <Typography variant="overline" color="text.secondary">
            {otherLabel}
          </Typography>
        </Box>
      )}
      {mode === "inline" && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ px: 1, mb: 0.5 }}>
          Barrato: solo in «{baseLabel}». Sottolineato: solo in «{otherLabel}».
        </Typography>
      )}
      <Stack spacing={1}>
        {blocks.map((b, i) => (
          <BlockRow
            key={i}
            block={b}
            index={i}
            ordinal={ordinals[i]}
            total={total}
            mode={mode}
            readOnly={readOnly}
            accepted={decisions?.[i] ?? true}
            onDecide={onDecide}
          />
        ))}
      </Stack>
    </Box>
  );
}
