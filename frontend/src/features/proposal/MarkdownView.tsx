import { Fragment, memo } from "react";
import { Box } from "@mui/material";
import { parseBlocks, type Block, type Inline } from "../../lib/miniMarkdown";

function renderInline(nodes: Inline[]) {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return <Fragment key={i}>{n.v}</Fragment>;
      case "em":
        return <em key={i}>{renderInline(n.c)}</em>;
      case "strong":
        return <strong key={i}>{renderInline(n.c)}</strong>;
      case "code":
        return <code key={i}>{n.v}</code>;
    }
  });
}

function renderBlocks(blocks: Block[]) {
  return blocks.map((b, i) => {
    switch (b.t) {
      case "p":
        return <p key={i}>{renderInline(b.c)}</p>;
      case "h": {
        const Tag = `h${Math.min(6, b.level + 1)}` as "h2";
        return <Tag key={i}>{renderInline(b.c)}</Tag>;
      }
      case "quote":
        return <blockquote key={i}>{renderBlocks(b.c)}</blockquote>;
      case "ul":
      case "ol": {
        const List = b.t;
        return (
          <List key={i}>
            {b.items.map((it, j) => (
              <li key={j}>{renderInline(it)}</li>
            ))}
          </List>
        );
      }
      case "hr":
        return <hr key={i} />;
    }
  });
}

/** Read-only formatted Markdown of the finished proposal. */
export const MarkdownView = memo(function MarkdownView({ text }: { text: string }) {
  return (
    <Box
      component="article"
      sx={(theme) => ({
        fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif',
        fontSize: 17,
        lineHeight: 1.7,
        color: theme.palette.text.primary,
        "& p": { m: 0, mb: 1.5 },
        "& h2, & h3, & h4, & h5, & h6, & h7": { mt: 2, mb: 1, lineHeight: 1.3 },
        "& blockquote": {
          m: 0,
          mb: 1.5,
          pl: 2,
          borderLeft: `3px solid ${theme.palette.divider}`,
          color: theme.palette.text.secondary,
        },
        "& ul, & ol": { mt: 0, mb: 1.5, pl: 3 },
        "& code": { fontFamily: "monospace", fontSize: "0.9em" },
        "& hr": { border: 0, borderTop: `1px solid ${theme.palette.divider}`, my: 2 },
      })}
    >
      {renderBlocks(parseBlocks(text))}
    </Box>
  );
});
