/**
 * Manuscript export (FR-04.3): the dialog state and the export itself.
 *
 * Rules:
 *  - the open scene is flushed first (the export reads the saved drafts); when that fails nothing is
 *    exported and the author is told;
 *  - the file is chosen with the native dialog (ChooseExportPath) or typed: the dialog does not exist
 *    in the browser build, so the path field is always there; a cancelled dialog changes nothing;
 *  - author and subtitle are remembered while the project stays open; reset() (project change)
 *    drops everything, so an answer in flight for the old project is ignored (epoch);
 *  - no state selected means no scene would be exported: the export is refused before any call.
 */
import { create } from "zustand";
import { ProjectService, SceneStatus, type ExportInput, type ExportResult } from "../lib/backend";
import { errorCode, userMessage } from "../lib/errors";
import { useProjectStore } from "./projectStore";
import { useSceneStore } from "./sceneStore";

export type ExportFormat = "md" | "docx" | "epub";

export const EXPORT_FORMATS: readonly { value: ExportFormat; label: string; ext: string }[] = [
  { value: "md", label: "Markdown (.md)", ext: ".md" },
  { value: "docx", label: "Word (.docx)", ext: ".docx" },
  { value: "epub", label: "EPUB 3 (.epub)", ext: ".epub" },
];

export const EXPORT_STATUSES: readonly { value: SceneStatus; label: string }[] = [
  { value: SceneStatus.StatusDraft, label: "Bozza" },
  { value: SceneStatus.StatusInReview, label: "In revisione" },
  { value: SceneStatus.StatusNeedsRevision, label: "Da rivedere" },
  { value: SceneStatus.StatusApproved, label: "Approvata" },
];

export const EXPORT_FLUSH_FAILED_TEXT =
  "Non sono riuscito a salvare il testo della scena aperta: l'esportazione è stata annullata per non usare una versione vecchia.";
export const EXPORT_PATH_REQUIRED_TEXT = "Scegli o scrivi dove salvare il file.";

type ExportPhase = "idle" | "choosing" | "exporting";

interface ExportState {
  open: boolean;
  format: ExportFormat;
  path: string;
  statuses: SceneStatus[];
  includeSceneTitles: boolean;
  includeActTitles: boolean;
  author: string;
  subtitle: string;
  phase: ExportPhase;
  result: ExportResult | null;
  error: string | null;
  /** Set when the destination exists: the exact input to resend with overwrite once confirmed. */
  overwritePending: ExportInput | null;
  openDialog: () => void;
  closeDialog: () => void;
  setFormat: (format: ExportFormat) => void;
  setPath: (path: string) => void;
  toggleStatus: (status: SceneStatus) => void;
  setIncludeSceneTitles: (on: boolean) => void;
  setIncludeActTitles: (on: boolean) => void;
  setAuthor: (author: string) => void;
  setSubtitle: (subtitle: string) => void;
  /** Native save dialog; a cancel leaves the path as it was. */
  choosePath: () => Promise<void>;
  /** Flushes the scene, then exports. Resolves true when the file was written. */
  run: () => Promise<boolean>;
  /** The author agreed to replace the existing file: resends the same input with overwrite. */
  confirmOverwrite: () => Promise<boolean>;
  /** The author refused: nothing is sent. */
  cancelOverwrite: () => void;
  reset: () => void;
}

const ALL_STATUSES = EXPORT_STATUSES.map((s) => s.value);
const KNOWN_EXT = /\.(md|docx|epub)$/i;

/** The path with the extension of `format` (a known one is replaced, others are kept). */
export function withFormatExt(path: string, format: ExportFormat): string {
  const ext = EXPORT_FORMATS.find((f) => f.value === format)?.ext ?? "";
  if (!path || !KNOWN_EXT.test(path)) return path;
  return path.replace(KNOWN_EXT, ext);
}

/** File name suggested from the project title, without characters a file system refuses. */
export function suggestedName(): string {
  const title = useProjectStore.getState().project?.title ?? "";
  const clean = title
    .replace(/[\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean || "Manoscritto";
}

const INITIAL = {
  open: false,
  format: "docx" as ExportFormat,
  path: "",
  statuses: ALL_STATUSES,
  includeSceneTitles: true,
  includeActTitles: true,
  author: "",
  subtitle: "",
  phase: "idle" as ExportPhase,
  result: null,
  error: null,
  overwritePending: null,
};

/** Bumped by reset(): an answer from before it belongs to another project. */
let epoch = 0;

export const useExportStore = create<ExportState>()((set, get) => {
  /** Any change of the options makes the last result and error obsolete. */
  const edit = (patch: Partial<ExportState>) =>
    set({ ...patch, result: null, error: null, overwritePending: null });

  /** One ExportManuscript call; a file_exists answer asks the author instead of failing. */
  const send = async (input: ExportInput, mine: number): Promise<boolean> => {
    try {
      const result = await ProjectService.ExportManuscript(input);
      if (mine !== epoch) return false;
      set({ phase: "idle", result });
      return true;
    } catch (err) {
      if (mine !== epoch) return false;
      if (errorCode(err) === "file_exists" && !input.overwrite) {
        set({ phase: "idle", overwritePending: input });
        return false;
      }
      throw err;
    }
  };

  return {
    ...INITIAL,
    openDialog: () => set({ open: true, result: null, error: null, overwritePending: null }),
    closeDialog: () => {
      // The export in flight cannot be cancelled: the dialog stays until it ends.
      if (get().phase === "exporting") return;
      set({ open: false });
    },
    setFormat: (format) => edit({ format, path: withFormatExt(get().path, format) }),
    setPath: (path) => edit({ path }),
    toggleStatus: (status) => {
      const has = get().statuses.includes(status);
      edit({
        statuses: has
          ? get().statuses.filter((s) => s !== status)
          : ALL_STATUSES.filter((s) => s === status || get().statuses.includes(s)),
      });
    },
    setIncludeSceneTitles: (includeSceneTitles) => edit({ includeSceneTitles }),
    setIncludeActTitles: (includeActTitles) => edit({ includeActTitles }),
    setAuthor: (author) => edit({ author }),
    setSubtitle: (subtitle) => edit({ subtitle }),

    choosePath: async () => {
      if (get().phase !== "idle") return;
      const mine = epoch;
      set({ phase: "choosing", error: null, overwritePending: null });
      try {
        const chosen = await ProjectService.ChooseExportPath(get().format, suggestedName());
        if (mine !== epoch) return;
        set({ phase: "idle", ...(chosen ? { path: chosen, result: null } : {}) });
      } catch (err) {
        if (mine === epoch) set({ phase: "idle", error: userMessage(err) });
      }
    },

    run: async () => {
      const s = get();
      if (s.phase !== "idle" || s.statuses.length === 0) return false;
      const path = s.path.trim();
      if (!path) {
        set({ error: EXPORT_PATH_REQUIRED_TEXT, result: null });
        return false;
      }
      const mine = epoch;
      set({ phase: "exporting", error: null, result: null, overwritePending: null });
      try {
        const saved = await useSceneStore
          .getState()
          .flush()
          .catch(() => false);
        if (mine !== epoch) return false;
        if (!saved) {
          set({ phase: "idle", error: EXPORT_FLUSH_FAILED_TEXT });
          return false;
        }
        const input: ExportInput = {
          format: s.format,
          path,
          // An empty list means every state.
          statuses: s.statuses.length === ALL_STATUSES.length ? [] : s.statuses,
          includeSceneTitles: s.includeSceneTitles,
          includeActTitles: s.includeActTitles,
          subtitle: s.subtitle.trim(),
          author: s.author.trim(),
          // Replacing a file is always an explicit answer (confirmOverwrite), never implicit.
          overwrite: false,
        };
        return await send(input, mine);
      } catch (err) {
        if (mine === epoch) set({ phase: "idle", error: userMessage(err) });
        return false;
      }
    },

    confirmOverwrite: async () => {
      const pending = get().overwritePending;
      if (!pending || get().phase !== "idle") return false;
      const mine = epoch;
      set({ phase: "exporting", error: null, result: null, overwritePending: null });
      try {
        return await send({ ...pending, overwrite: true }, mine);
      } catch (err) {
        if (mine === epoch) set({ phase: "idle", error: userMessage(err) });
        return false;
      }
    },

    cancelOverwrite: () => set({ overwritePending: null }),

    reset: () => {
      epoch++;
      set({ ...INITIAL, statuses: ALL_STATUSES });
    },
  };
});
