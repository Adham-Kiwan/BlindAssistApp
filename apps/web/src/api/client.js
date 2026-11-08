// Every call the dashboard makes to the API goes through this file (P5-T01, D-054).
// URLs are relative: the browser asks the page's own address and Vite forwards /api to the API.
// Each reply is checked with a Zod schema from packages/shared, so a wrong shape fails here,
// with a clear error, instead of showing up later as a blank panel.

/** A request that failed. `status` is the HTTP status, or 0 when the server could not be reached. */
export class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/** Build `path?a=1&b=2`, leaving out values that are undefined or empty. */
function withQuery(path, query = {}) {
  const filled = Object.entries(query).filter(([, value]) => value !== undefined && value !== '');
  return filled.length ? `${path}?${new URLSearchParams(filled)}` : path;
}

/** The API answers errors as `{ error: "..." }`; anything else falls back to the status code. */
async function errorMessage(response) {
  try {
    const body = await response.json();
    return body.error ?? `request failed (${response.status})`;
  } catch {
    return `request failed (${response.status})`;
  }
}

/**
 * Send one request and return the validated reply.
 * @param {string} method
 * @param {string} url
 * @param {{ parse: (value: unknown) => any } | undefined} schema  undefined only for 204 replies
 * @param {object} [body]  sent as JSON
 */
async function request(method, url, schema, body) {
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'cannot reach the server');
  }
  if (!response.ok) throw new ApiError(response.status, await errorMessage(response));
  if (response.status === 204) return undefined; // "done, nothing to send back"
  return schema.parse(await response.json());
}

/** GET `path`, with optional query values, and validate the reply with `schema`. */
export function apiGet(path, schema, query) {
  return request('GET', withQuery(path, query), schema);
}

/** POST a JSON `body` to `path` and validate the reply with `schema`. */
export function apiPost(path, body, schema) {
  return request('POST', path, schema, body);
}

/** DELETE `path`. Pass `schema` when the endpoint replies with JSON instead of 204. */
export function apiDelete(path, schema) {
  return request('DELETE', path, schema);
}
