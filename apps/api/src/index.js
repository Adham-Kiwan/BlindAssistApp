import { fileURLToPath } from 'node:url';
import express from 'express';
import { healthSchema } from '@blindassist/shared';
import { config } from './config.js';
import { attachEventSocket } from './events/socket.js';
import { migrate } from './db/migrate.js';
import { startRetentionTimer } from './retention/retention.js';
import { errorHandler } from './http/errors.js';
import { askRouter } from './routes/ask.js';
import { dataRouter } from './routes/data.js';
import { framesRouter } from './routes/frames.js';
import { providerRouter } from './routes/provider.js';
import { qaRouter } from './routes/qa.js';
import { alertsRouter } from './routes/alerts.js';
import { retentionRouter } from './routes/retention.js';
import { searchRouter } from './routes/search.js';
import { sessionsRouter } from './routes/sessions.js';
import { streamRouter } from './routes/stream.js';
import { startSampler } from './stream/sampler.js';

const app = express();
app.use(express.json({ limit: '100kb' })); // JSON bodies are small; images come as multipart

// Health check used by Docker and by `make verify`.
app.get('/health', (_req, res) => {
  res.json(healthSchema.parse({ service: 'api', status: 'ok' }));
});

// Dev tools as plain static files (P3-T02, D-037): /dev/publish → public/dev/publish.html.
const devDir = fileURLToPath(new URL('../public/dev', import.meta.url));
app.use('/dev', express.static(devDir, { extensions: ['html'] }));

app.use('/api/sessions', sessionsRouter);
app.use('/api/frames', framesRouter);
app.use('/api/search', searchRouter);
app.use('/api/retention', retentionRouter);
app.use('/api/data', dataRouter);
app.use('/api/stream', streamRouter);
app.use('/api/provider', providerRouter);
app.use('/api/ask', askRouter);
app.use('/api/qa', qaRouter);
app.use('/api/alerts', alertsRouter);
app.use(errorHandler); // last: catches errors from every route above

// The schema must be current before any request touches the database (D-027).
const applied = await migrate();
console.log(
  applied.length ? `migrations applied: ${applied.join(', ')}` : 'database schema up to date',
);
// Retention needs the schema too, so it starts after the migrations (D-034).
startRetentionTimer();
// The sampler stores frames, so it also waits for the schema (P3-T03, D-037).
startSampler();

const server = app.listen(config.PORT, '0.0.0.0', () => {
  console.log(`api listening on port ${config.PORT}`);
});
// Live events share the HTTP port: ws://<host>:3000/ws (P3-T05, D-039).
attachEventSocket(server);
