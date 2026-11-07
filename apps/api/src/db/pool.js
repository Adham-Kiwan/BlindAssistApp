import pg from 'pg';
import { config } from '../config.js';

// Postgres `bigint` (type id 20) can exceed JavaScript's safe integer range, so `pg` returns it
// as a string by default. Our ids and counts stay far below 2^53, so read them as numbers.
pg.types.setTypeParser(20, (value) => Number(value));

// One shared pool of database connections for the whole API.
// A pool reuses a few open connections instead of opening a new one per query.
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 5 });
