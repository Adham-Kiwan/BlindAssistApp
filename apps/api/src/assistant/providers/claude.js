import { config } from '../../config.js';
import { ANSWER_JSON_SCHEMA } from './answerSchema.js';
import { ProviderHttpError, postJson } from './http.js';

// Anthropic Claude (P6-T06, D-009), default model claude-haiku-5-5 (fast and cheap, sees images).
// REST endpoint: POST {base}/v1/messages with the x-api-key and anthropic-version headers.
// Plain fetch like the other providers: the official SDK would bring its own retry loop, and the
// retries must stay in one place (callWithBackoff.js) so the free-tier rules hold for every provider.
//
// output_config.format asks Claude to reply with JSON in exactly our shape (structured outputs).
// effort "low": a one-sentence description needs little thinking, and every second counts while
// the user waits for the spoken answer.

/** @type {import('./index.js').VlmProvider} */
export const claudeProvider = {
  name: 'claude',
  async answer({ system, question, frames }) {
    if (!config.ANTHROPIC_API_KEY)
      throw new ProviderHttpError(0, 'ANTHROPIC_API_KEY is not set in .env');
    const content = [{ type: 'text', text: `Question: ${question}` }];
    for (const frame of frames) {
      content.push({ type: 'text', text: frame.label });
      content.push({
        type: 'image',
        source: { type: 'base64', media_type: 'image/jpeg', data: frame.jpegBase64 },
      });
    }
    const reply = await postJson(
      `${config.ANTHROPIC_BASE_URL}/v1/messages`,
      { 'x-api-key': config.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' },
      {
        model: config.CLAUDE_MODEL,
        max_tokens: 4096, // room for the model's thinking plus a short JSON answer
        system,
        messages: [{ role: 'user', content }],
        output_config: {
          effort: 'low',
          format: { type: 'json_schema', schema: ANSWER_JSON_SCHEMA },
        },
      },
    );
    // A refusal or a cut-off reply has no usable JSON; "" makes the assistant say "I'm not sure".
    if (reply.stop_reason === 'refusal' || reply.stop_reason === 'max_tokens') return '';
    return (reply.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
  },
};
