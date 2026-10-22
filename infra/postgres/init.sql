-- Runs once, the first time the database volume is created.
-- Tables are created later by the SQL migrations (Phase 2); here we only enable pgvector.
CREATE EXTENSION IF NOT EXISTS vector;
