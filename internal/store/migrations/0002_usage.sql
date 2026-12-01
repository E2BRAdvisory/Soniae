-- M7 Model Matrix: richer per-call accounting. Existing rows get the neutral
-- defaults (unknown provider, no cache writes, no duration).
ALTER TABLE llm_usage ADD COLUMN provider_id        TEXT    NOT NULL DEFAULT '';
ALTER TABLE llm_usage ADD COLUMN tokens_cache_write INTEGER NOT NULL DEFAULT 0;
ALTER TABLE llm_usage ADD COLUMN duration_ms        INTEGER NOT NULL DEFAULT 0;
CREATE INDEX llm_usage_role_created ON llm_usage (role, created_at);
