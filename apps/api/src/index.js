import express from 'express';
import { healthSchema } from '@blindassist/shared';

const app = express();
const port = Number(process.env.PORT ?? 3000);

// Health check used by Docker and by `make verify`.
app.get('/health', (_req, res) => {
  res.json(healthSchema.parse({ service: 'api', status: 'ok' }));
});

app.listen(port, '0.0.0.0', () => {
  console.log(`api listening on port ${port}`);
});
