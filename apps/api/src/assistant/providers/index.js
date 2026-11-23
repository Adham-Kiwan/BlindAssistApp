import { config } from '../../config.js';
import { claudeProvider } from './claude.js';
import { geminiProvider } from './gemini.js';
import { mockProvider } from './mock.js';
import { openaiProvider } from './openai.js';

// The VlmProvider interface (P6-T04, D-009). Every AI service the assistant can use is one object
// with the same shape, so the rest of the code never knows which one answers. VLM_PROVIDER in .env
// picks it.
//
// A provider gets the prompt and the evidence frames and returns the model's RAW text. It does not
// parse or check that text: the assistant does that the same way for every provider (prompt.js
// parses the JSON, guardrails.js checks it), so a careless provider cannot skip the guardrails.

/**
 * One frame the model may look at.
 * @typedef {{
 *   id: number,
 *   label: string,        // "Frame 12, 40 seconds ago. Text read on it: EXIT. Objects: door."
 *   jpegBase64: string,   // the stored JPEG, base64
 *   ocr_text: string,     // also in the label; the mock reads it directly
 *   objects: { label: string }[],
 * }} EvidenceFrame
 */

/**
 * What the assistant sends to a provider.
 * @typedef {{
 *   system: string,          // the rules (prompt.js)
 *   question: string,        // the user's question, as asked
 *   lang: 'en' | 'fr',
 *   frames: EvidenceFrame[], // best evidence first
 * }} VlmRequest
 */

/**
 * @typedef {{
 *   name: 'gemini' | 'claude' | 'openai' | 'mock',
 *   answer: (request: VlmRequest) => Promise<string>,   // the model's raw reply text
 * }} VlmProvider
 */

/** @type {Record<string, VlmProvider>} */
const PROVIDERS = {
  gemini: geminiProvider,
  claude: claudeProvider,
  openai: openaiProvider,
  mock: mockProvider,
};

/**
 * The provider .env selects.
 * @returns {VlmProvider}
 */
export function currentProvider() {
  return PROVIDERS[config.VLM_PROVIDER];
}
