import { useEffect, useState } from "react";
import { userMessage } from "../../lib/errors";
import { peekRevisionContent, useRevisionsStore } from "../../stores/revisionsStore";

export interface RevisionContent {
  /** The text, or null while it is being read (or after an error). */
  text: string | null;
  error: string | null;
}

interface Loaded {
  id: string;
  text: string | null;
  error: string | null;
}

/** Text of a revision (cached by the store); null id means nothing to read. */
export function useRevisionContent(revisionId: string | null): RevisionContent {
  const fetchContent = useRevisionsStore((s) => s.fetchContent);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (revisionId === null || peekRevisionContent(revisionId) !== undefined) return;
    let cancelled = false;
    fetchContent(revisionId).then(
      (text) => {
        if (!cancelled) setLoaded({ id: revisionId, text, error: null });
      },
      (err: unknown) => {
        if (!cancelled) setLoaded({ id: revisionId, text: null, error: userMessage(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [revisionId, fetchContent]);

  if (revisionId === null) return { text: null, error: null };
  const known = peekRevisionContent(revisionId);
  if (known !== undefined) return { text: known, error: null };
  if (loaded && loaded.id === revisionId) return { text: loaded.text, error: loaded.error };
  return { text: null, error: null };
}
