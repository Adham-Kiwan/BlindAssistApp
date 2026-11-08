import { useEffect, useState } from 'react';
import { apiGet } from './client.js';

/**
 * Load one API value while the socket is up.
 * @param {string} path
 * @param {{ parse: (value: unknown) => any }} schema
 * @param {boolean} active  false = do not load (the socket is down)
 * @param {number | string | undefined} reloadKey  a new value loads again at once
 * @param {number} [everyMs]  also load again on this timer
 */
export function useLoadedValue(path, schema, active, reloadKey, everyMs) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!active) return undefined;
    let current = true; // a reply that arrives after a newer request started is ignored
    function load() {
      apiGet(path, schema)
        .then((reply) => {
          if (!current) return;
          setValue(reply);
          setError(null);
        })
        .catch((failure) => {
          if (!current) return;
          setValue(null); // an old number must not stay on screen as if it were current
          setError(failure.message);
        });
    }
    load();
    const timer = everyMs ? setInterval(load, everyMs) : undefined;
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [path, schema, active, reloadKey, everyMs]);

  return { value, error };
}
