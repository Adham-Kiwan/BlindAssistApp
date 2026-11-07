import express from 'express';
import { healthSchema } from '@blindassist/shared';
import { config } from './config.js';
import { migrate } from './db/migrate.js';
import { errorHandler } from './http/errors.js';
import { framesRouter } from './routes/frames.js';
import { searchRouter } from './routes/search.js';
import { sessionsRouter } from './routes/sessions.js';

const app = express();
app.use(express.json({ limit: '100kb' })); // JSON bodies are small; images come as multipart

// Health check used by Docker and by `make verify`.
app.get('/health', (_req, res) => {
  res.json(healthSchema.parse({ service: 'api', status: 'ok' }));
});

app.use('/api/sessions', sessionsRouter);
app.use('/api/frames', framesRouter);
app.use('/api/search', searchRouter);
app.use(errorHandler); // last: catches errors from every route above

// The schema must be current before any request touches the database (D-027).
const applied = await migrate();
console.log(
  applied.length ? `migrations applied: ${applied.join(', ')}` : 'database schema up to date',
);

app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`api listening on port ${config.PORT}`);
});
