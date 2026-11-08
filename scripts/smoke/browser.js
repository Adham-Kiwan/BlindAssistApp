// Opens a page in a real headless browser and drives it, for the checks only a browser can answer
// (React rendered, the socket connected). Uses the DevTools protocol over Node's built-in WebSocket,
// so it adds no dependency. See docs/services/web.md → "How to run and check it".
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BROWSERS = [
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const DEBUG_PORT = 9333;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Path of an installed browser, or null when there is none. */
export function findBrowser() {
  return BROWSERS.find((path) => existsSync(path)) ?? null;
}

/** Wait until the browser's debug port lists a page, and return that page's socket address. */
async function waitForPageSocket() {
  for (let i = 0; i < 50; i++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
      const page = targets.find((target) => target.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // the browser is still starting
    }
    await sleep(200);
  }
  throw new Error('the browser did not open its debug port');
}

/**
 * Start a throw-away browser and open `url` in it.
 * @param {string} browserPath  from findBrowser()
 * @param {string} url
 */
export async function openPage(browserPath, url) {
  const profile = mkdtempSync(join(tmpdir(), 'blindassist-smoke-'));
  const child = spawn(
    browserPath,
    [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const socket = new WebSocket(await waitForPageSocket());
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('could not connect to the browser'));
  });

  let nextId = 1;
  const waiting = new Map(); // request id → the promise waiting for its reply
  const pageErrors = []; // console.error calls and uncaught exceptions in the page

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      pageErrors.push(message.params.exceptionDetails.text);
    } else if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      pageErrors.push(message.params.args.map((arg) => arg.description ?? arg.value).join(' '));
    }
  };

  /** Send one DevTools command and wait for its reply. */
  function send(method, params = {}) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Run JavaScript in the page (promises are awaited) and return its JSON-compatible result. */
  async function evaluate(expression) {
    const reply = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.text);
    return reply.result.value;
  }

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url });

  return {
    evaluate,
    pageErrors,

    /** Poll `expression` until it is true. Returns false when `seconds` run out. */
    async waitFor(expression, seconds) {
      const deadline = Date.now() + seconds * 1000;
      while (Date.now() < deadline) {
        try {
          if (await evaluate(expression)) return true;
        } catch {
          // the page may be loading; try again
        }
        await sleep(100);
      }
      return false;
    },

    /** Save what the page looks like right now as a PNG. */
    async screenshot(path) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(path, Buffer.from(data, 'base64'));
    },

    /** Close the browser and delete its temporary profile. */
    async close() {
      socket.close();
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGTERM');
      await Promise.race([exited, sleep(3000)]);
      child.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}
