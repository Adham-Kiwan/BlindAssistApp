import multer from 'multer';
import { ZodError } from 'zod';

/** An error that already knows which HTTP status it should produce. */
export class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Express error handler: turns any thrown error into a JSON reply `{ error }`.
 * Express 5 forwards errors thrown in async route handlers here automatically.
 * @type {import('express').ErrorRequestHandler}
 */
// eslint-disable-next-line no-unused-vars -- Express recognises error handlers by their 4 parameters
export function errorHandler(error, _req, res, _next) {
  if (error instanceof ZodError) {
    res.status(400).json({ error: 'invalid request', issues: error.issues });
  } else if (error instanceof multer.MulterError) {
    res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: error.message });
  } else if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message });
  } else {
    console.error(error);
    res.status(500).json({ error: 'internal error' });
  }
}
