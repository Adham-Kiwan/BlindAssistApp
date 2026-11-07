import express from 'express';
import { healthSchema } from '@blindassist/shared';
import { config } from './config.js';
import { migrate } from './db/migrate.js';

const app = express();

// Health check used by Docker and by `make verify`.
app.get('/health', (_req, res) => {
  res.json(healthSchema.parse({ service: 'api', status: 'ok' }));
});

// The schema must be current before any request touches the database (D-027).
const applied = await migrate();
console.log(
  applied.length ? `migrations applied: ${applied.join(', ')}` : 'database schema up to date',
);

app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`api listening on port ${config.PORT}`);
});
