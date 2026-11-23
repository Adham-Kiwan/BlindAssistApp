// The JSON shape every model is asked to reply with (P6-T07), written as a JSON Schema because
// that is what the providers' "structured output" options take. The same shape is checked again
// with Zod (vlmAnswerSchema in packages/shared) when the reply comes back, because a provider's
// promise is not a guarantee.
export const ANSWER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    confidence: { type: 'number' },
    evidence_frame_ids: { type: 'array', items: { type: 'integer' } },
  },
  required: ['answer', 'confidence', 'evidence_frame_ids'],
  additionalProperties: false,
};
