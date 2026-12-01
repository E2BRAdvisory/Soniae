/**
 * Milkdown/Crepe editor, reduced to prose (ADR 0003): headings, emphasis,
 * quotes, lists and links. No tables, LaTeX, images, code blocks or AI.
 * This module is loaded lazily (see EditorPane) so Milkdown stays out of the
 * startup bundle.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Box } from "@mui/material";
import { Crepe, CrepeFeature } from "@milkdown/crepe";
import { editorViewCtx, editorViewOptionsCtx } from "@milkdown/kit/core";
import { $prose } from "@milkdown/kit/utils";
import "@milkdown/crepe/theme/common/style.css";
import { useReviewerStore, type HighlightRequest } from "../../stores/reviewerStore";
import { registerEditorSource, useSceneStore } from "../../stores/sceneStore";
import { useSearchStore } from "../../stores/searchStore";
import { useUiPrefsStore } from "../../stores/uiPrefsStore";
import { useUiStore } from "../../stores/uiStore";
import { editorSx, type EditorLook } from "./editorTheme";
import { createCurrentBlockPlugin, createTypewriterPlugin } from "./focusPlugins";
import {
  applyQuoteHighlight,
  clearQuoteHighlight,
  createQuoteHighlightPlugin,
} from "./quoteHighlight";

interface Props {
  /** Markdown the editor starts from. Changing it does nothing: remount with a new key. */
  initialValue: string;
  /** The key the parent mounted this editor with, echoed in the callbacks. */
  editorKey: number;
  onChange: (md: string, key: number) => void;
  /** Called once, with the canonical form of initialValue. */
  onReady: (canonical: string, key: number) => void;
  readOnly?: boolean;
}

export default function MilkdownEditor({
  initialValue,
  editorKey,
  onChange,
  onReady,
  readOnly = false,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const crepeRef = useRef<Crepe | null>(null);
  const callbacks = useRef({ onChange, onReady });
  const readOnlyRef = useRef(readOnly);
  const [failure, setFailure] = useState<string | null>(null);
  // Look and Focus change the styles of the host only: the editor is not rebuilt.
  const fontSize = useUiPrefsStore((s) => s.prefs.editorFontSize);
  const width = useUiPrefsStore((s) => s.prefs.editorWidth);
  const typewriter = useUiPrefsStore((s) => s.prefs.typewriter);
  const focusMode = useUiStore((s) => s.focusMode);
  const look = useMemo<EditorLook>(
    () => ({ fontSize, width, typewriter }),
    [fontSize, width, typewriter],
  );

  useEffect(() => {
    callbacks.current = { onChange, onReady };
    readOnlyRef.current = readOnly;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let created = false;
    let unregister: (() => void) | null = null;
    let unsubscribeHighlight: (() => void) | null = null;

    const crepe = new Crepe({
      root: host,
      defaultValue: initialValue,
      features: {
        [CrepeFeature.CodeMirror]: false,
        [CrepeFeature.ImageBlock]: false,
        [CrepeFeature.Table]: false,
        [CrepeFeature.Latex]: false,
        [CrepeFeature.TopBar]: false,
        [CrepeFeature.AI]: false,
      },
      featureConfigs: {
        [CrepeFeature.Placeholder]: { text: "Scrivi qui la scena…", mode: "doc" },
        [CrepeFeature.Toolbar]: {
          boldLabel: "Grassetto",
          italicLabel: "Corsivo",
          codeLabel: "Codice",
          linkLabel: "Link",
          strikethroughLabel: "Barrato",
        },
        [CrepeFeature.BlockEdit]: {
          textGroup: {
            label: "Testo",
            text: { label: "Paragrafo" },
            h1: { label: "Titolo 1" },
            h2: { label: "Titolo 2" },
            h3: { label: "Titolo 3" },
            h4: null,
            h5: null,
            h6: null,
            quote: { label: "Citazione" },
            divider: null,
          },
          listGroup: {
            label: "Elenchi",
            bulletList: { label: "Elenco puntato" },
            orderedList: { label: "Elenco numerato" },
            taskList: null,
          },
          advancedGroup: null,
        },
      },
    });
    crepe.editor.config((ctx) => {
      ctx.update(editorViewOptionsCtx, (prev) => ({
        ...prev,
        attributes: {
          ...(typeof prev.attributes === "object" ? prev.attributes : {}),
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": "Testo della scena",
          spellcheck: "true",
          lang: "it",
        },
      }));
    });

    // Quotes of the Reviewer: a decoration (the text is never touched), cleared by the plugin
    // itself as soon as the document changes.
    const highlightPlugin = createQuoteHighlightPlugin({
      onCleared: () => useReviewerStore.getState().clearHighlight(),
    });
    crepe.editor.use($prose(() => highlightPlugin));
    crepe.editor.use($prose(() => createCurrentBlockPlugin()));
    crepe.editor.use(
      $prose(() =>
        createTypewriterPlugin({ isEnabled: () => useUiPrefsStore.getState().prefs.typewriter }),
      ),
    );

    crepe
      .create()
      .then(() => {
        created = true;
        if (disposed) {
          void crepe.destroy();
          return;
        }
        crepeRef.current = crepe;
        crepe.setReadonly(readOnlyRef.current);
        // The canonical form of the loaded text is the baseline of the autosave.
        callbacks.current.onReady(crepe.getMarkdown(), editorKey);
        // Registered after creation so loading the text never counts as an edit.
        crepe.on((l) => l.markdownUpdated((_ctx, md) => callbacks.current.onChange(md, editorKey)));
        unregister = registerEditorSource(editorKey, () => crepe.getMarkdown());
        // A request left over from the previous text does not apply to this one.
        useReviewerStore.getState().clearHighlight();
        const run = (req: HighlightRequest | null) => {
          try {
            crepe.editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              if (!req) clearQuoteHighlight(view);
              else {
                useReviewerStore
                  .getState()
                  .setHighlightMatches(applyQuoteHighlight(view, req.quotes));
              }
            });
          } catch {
            // The editor is being destroyed: nothing to highlight.
          }
        };
        unsubscribeHighlight = useReviewerStore.subscribe((s, prev) => {
          if (s.highlight !== prev.highlight) run(s.highlight);
        });
        // Arriving from a search result: mark the term that was found.
        const found = useSearchStore
          .getState()
          .takePendingHighlight(useSceneStore.getState().sceneId);
        if (found) useReviewerStore.getState().requestHighlight([found]);
      })
      .catch((err: unknown) => {
        if (!disposed) setFailure(err instanceof Error ? err.message : String(err));
      });

    return () => {
      disposed = true;
      unregister?.();
      unsubscribeHighlight?.();
      crepeRef.current = null;
      // If creation is still running, the then() above destroys the editor.
      if (created) void crepe.destroy().catch(() => undefined);
    };
    // The editor is built once per mount; the parent changes `key` to rebuild it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    crepeRef.current?.setReadonly(readOnly);
  }, [readOnly]);

  if (failure) {
    return (
      <Alert severity="error" role="alert">
        Impossibile avviare l'editor: {failure}
      </Alert>
    );
  }
  return (
    <Box
      ref={hostRef}
      data-focus-mode={focusMode ? "true" : undefined}
      sx={(theme) => editorSx(theme, look)}
    />
  );
}
