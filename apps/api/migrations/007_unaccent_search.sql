-- P9-T11 fix 3 (D-087): accent-insensitive text search.
-- Tesseract often reads « RÉUNION » as "REUNION", while a French question says « réunion ». With the
-- 'simple' configuration (D-021) the two never matched. 'simple_unaccent' is 'simple' plus the
-- standard unaccent dictionary: both the stored OCR text and the question lose their accents.

CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TEXT SEARCH CONFIGURATION simple_unaccent (COPY = simple);
ALTER TEXT SEARCH CONFIGURATION simple_unaccent
  ALTER MAPPING FOR word, hword, hword_part, asciiword, asciihword, hword_asciipart
  WITH unaccent, simple;

-- A generated column cannot change its expression, so it is dropped and added again; Postgres
-- fills it for every existing row. The GIN index goes with the column and is created again.
ALTER TABLE frames DROP COLUMN tsv;
ALTER TABLE frames
  ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple_unaccent', ocr_text)) STORED;
CREATE INDEX frames_tsv ON frames USING gin (tsv);
