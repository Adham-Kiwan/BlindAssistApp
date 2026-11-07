import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

// P2-T01 migration runner (D-027).
// The schema lives in numbered .sql files (001_..., 002_...). The table `schema_migrations`
// remembers which files already ran, so each file runs exactly once per database.

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

// Any fixed number works: it names the lock so that two API processes starting at the same
// time cannot both run the same migration.
const LOCK_ID = 2026_0221;

/**
 * Apply every migration file that has not run yet, in file-name order.
 * @returns {Promise<string[]>} names of the files applied this time (empty = schema already current)
 */
export async function migrate() {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);

    const done = await client.query('SELECT filename FROM schema_migrations');
    const alreadyApplied = new Set(done.rows.map((row) => row.filename));
    const files = (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith('.sql')).sort();

    const applied = [];
    for (const file of files) {
      if (alreadyApplied.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      // One transaction per file: if any statement fails, the whole file is undone
      // and it is not recorded, so the database is never left half-migrated.
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${error.message}`, { cause: error });
      }
      applied.push(file);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}

// Run directly with `npm run migrate -w apps/api` (the API also calls migrate() at startup).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  migrate()
    .then((applied) =>
      console.log(applied.length ? `applied: ${applied.join(', ')}` : 'schema up to date'),
    )
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
