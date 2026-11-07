import pg from 'pg';
import { config } from '../config.js';

// One shared pool of database connections for the whole API.
// A pool reuses a few open connections instead of opening a new one per query.
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 5 });
