-- 0001_init: Soniae project schema (TR-03 + ADR 0004/0005).
-- Timestamps are UTC RFC3339 with nanoseconds, written by the store.

CREATE TABLE project_meta (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL CHECK (length(trim(title)) > 0),
    genre       TEXT NOT NULL DEFAULT '',
    logline     TEXT NOT NULL DEFAULT '',
    tone        TEXT NOT NULL DEFAULT '',
    pov         TEXT NOT NULL DEFAULT '',
    tense       TEXT NOT NULL DEFAULT '',
    style_guide TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);
-- project_meta holds exactly one row.
CREATE UNIQUE INDEX project_meta_single_row ON project_meta ((1));

CREATE TABLE project_settings (
    id                  INTEGER PRIMARY KEY CHECK (id = 1),
    refine_threshold    REAL    NOT NULL CHECK (refine_threshold >= 0 AND refine_threshold <= 10),
    refine_max_loops    INTEGER NOT NULL CHECK (refine_max_loops BETWEEN 0 AND 3),
    review_criteria_json TEXT   NOT NULL DEFAULT '[]',
    context_paragraphs  INTEGER NOT NULL CHECK (context_paragraphs >= 0),
    -- ADR 0006: per-project role overrides, unused for now.
    role_overrides_json TEXT
);

CREATE TABLE bible_entries (
    id           TEXT PRIMARY KEY,
    category     TEXT NOT NULL CHECK (category IN ('character', 'location', 'lore', 'timeline')),
    name         TEXT NOT NULL,
    summary      TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}'
                 CHECK (json_valid(details_json) AND json_type(details_json) = 'object'),
    updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);
CREATE INDEX bible_entries_category_name ON bible_entries (category, name);

CREATE TABLE manuscript_nodes (
    id          TEXT PRIMARY KEY,
    parent_id   TEXT REFERENCES manuscript_nodes (id) ON DELETE CASCADE,
    node_type   TEXT NOT NULL CHECK (node_type IN ('act', 'chapter', 'scene')),
    sort_order  INTEGER NOT NULL,
    title       TEXT NOT NULL,
    beat_prompt TEXT NOT NULL DEFAULT '',
    summary     TEXT NOT NULL DEFAULT '',
    -- Scenes only; acts and chapters have NULL.
    status      TEXT,
    -- No FK on purpose (circular with scene_revisions): the store checks it.
    active_revision_id TEXT,
    CHECK ((node_type = 'act') = (parent_id IS NULL)),
    CHECK ((node_type = 'scene' AND status IN ('draft', 'in_review', 'needs_revision', 'approved'))
        OR (node_type <> 'scene' AND status IS NULL))
);
CREATE INDEX manuscript_nodes_parent_sort ON manuscript_nodes (parent_id, sort_order);

CREATE TABLE scene_bible_links (
    scene_id TEXT NOT NULL REFERENCES manuscript_nodes (id) ON DELETE CASCADE,
    bible_id TEXT NOT NULL REFERENCES bible_entries (id) ON DELETE CASCADE,
    PRIMARY KEY (scene_id, bible_id)
);
CREATE INDEX scene_bible_links_bible ON scene_bible_links (bible_id);

CREATE TABLE scene_revisions (
    id          TEXT PRIMARY KEY,
    scene_id    TEXT NOT NULL REFERENCES manuscript_nodes (id) ON DELETE CASCADE,
    version_num INTEGER NOT NULL CHECK (version_num >= 1),
    author_type TEXT NOT NULL CHECK (author_type IN ('human', 'writer_ai', 'refine_ai')),
    model_used  TEXT NOT NULL DEFAULT '',
    content_md  TEXT NOT NULL,
    word_count  INTEGER NOT NULL,
    -- Kept for TR-03 conformity, never written (ADR 0005: see revision_reviews).
    review_report_json TEXT,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now')),
    UNIQUE (scene_id, version_num)
);

-- Revisions are immutable: INSERT only (human-in-the-loop invariant).
CREATE TRIGGER scene_revisions_no_update
BEFORE UPDATE ON scene_revisions
BEGIN
    SELECT RAISE(ABORT, 'scene_revisions is immutable');
END;

CREATE TABLE scene_drafts (
    scene_id         TEXT PRIMARY KEY REFERENCES manuscript_nodes (id) ON DELETE CASCADE,
    content_md       TEXT NOT NULL DEFAULT '',
    base_revision_id TEXT,
    draft_version    INTEGER NOT NULL DEFAULT 0,
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);

CREATE TABLE revision_reviews (
    id          TEXT PRIMARY KEY,
    revision_id TEXT NOT NULL REFERENCES scene_revisions (id) ON DELETE CASCADE,
    job_id      TEXT NOT NULL,
    score       REAL NOT NULL,
    report_json TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);
CREATE INDEX revision_reviews_revision ON revision_reviews (revision_id);

CREATE TABLE llm_usage (
    id            TEXT PRIMARY KEY,
    job_id        TEXT NOT NULL,
    scene_id      TEXT REFERENCES manuscript_nodes (id) ON DELETE SET NULL,
    role          TEXT NOT NULL,
    model         TEXT NOT NULL,
    tokens_in     INTEGER NOT NULL DEFAULT 0,
    tokens_out    INTEGER NOT NULL DEFAULT 0,
    tokens_cached INTEGER NOT NULL DEFAULT 0,
    ttft_ms       INTEGER,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%f000Z', 'now'))
);
CREATE INDEX llm_usage_job ON llm_usage (job_id);

-- Standalone FTS5 table, kept in sync by the store in the same transaction
-- as the write that changes a scene title or draft (ADR 0005).
CREATE VIRTUAL TABLE manuscript_fts USING fts5 (
    scene_id UNINDEXED,
    title,
    content_md,
    tokenize = 'unicode61 remove_diacritics 2'
);
