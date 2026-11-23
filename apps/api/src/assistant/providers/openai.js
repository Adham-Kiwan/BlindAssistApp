import { config } from '../../config.js';
import { ANSWER_JSON_SCHEMA } from './answerSchema.js';
import { ProviderHttpError, postJson } from './http.js';

// Any OpenAI-compatible server (P6-T06, D-009): OpenRouter, Groq, vLLM, Ollama… Many services copy
// OpenAI's /chat/completions format, so one small file covers all of them. OPENAI_COMPAT_URL is the
// base (for example https://openrouter.ai/api/v1) and the model must accept images.
//
// Images go as data: URLs inside image_url parts. response_format json_schema asks for our JSON
// shape; servers that ignore it still get the shape from the prompt, and prompt.js checks it.

/** @type {import('./index.js').VlmProvider} */
export const openaiProvider = {
  name: 'openai',
  async answer({ system, question, frames }) {
    if (!config.OPENAI_COMPAT_URL || !config.OPENAI_COMPAT_MODEL)
      throw new ProviderHttpError(
        0,
        'OPENAI_COMPAT_URL and OPENAI_COMPAT_MODEL must be set in .env',
      );
    const content = [{ type: 'text', text: `Question: ${question}` }];
    for (const frame of frames) {
      content.push({ type: 'text', text: frame.label });
      content.push({
        type: 'image_url',
        image_url: { url: `data:image/jpeg;base64,${frame.jpegBase64}` },
      });
    }
    const headers = config.OPENAI_COMPAT_KEY
      ? { authorization: `Bearer ${config.OPENAI_COMPAT_KEY}` }
      : {};
    const reply = await postJson(
      `${config.OPENAI_COMPAT_URL.replace(/\/$/, '')}/chat/completions`,
      headers,
      {
        model: config.OPENAI_COMPAT_MODEL,
        max_tokens: 1024,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'answer', strict: true, schema: ANSWER_JSON_SCHEMA },
        },
      },
    );
    return reply.choices?.[0]?.message?.content ?? '';
  },
};
