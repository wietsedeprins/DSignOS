import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { AiAnswer, AiProvider, AiQuestion } from './ai-provider.js';

const MODEL = 'claude-opus-5-6';
/** Thinking counts too, and a full layout is about 4000. */
const MAX_TOKENS = 16_000;
/** Somebody is waiting for it. */
const TIMEOUT_MS = 100_000;

/** Claude, by Anthropic. */
export class ClaudeProvider implements AiProvider {
  private readonly client: Anthropic;

  constructor(apiKey: string, options: { fetch?: typeof fetch } = {}) {
    this.client = new Anthropic({
      ...{ apiKey, authToken: null, baseURL: 'https://api.anthropic.com' },
      ...{ timeout: TIMEOUT_MS, maxRetries: 1, ...options },
    });
  }

  async ask<Answer>({
    instructions,
    data,
    schema,
    effort,
  }: AiQuestion<Answer>): Promise<AiAnswer<Answer>> {
    const { type, schema: shape } = betaZodOutputFormat(schema);
    const message = await this.client.beta.messages.create({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: instructions,
      messages: [{ role: 'user', content: JSON.stringify(data) }],
      output_config: { effort, format: { type, schema: shape } },
      // When this model declines a harmless question, another one of Anthropic answers it.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    const { input_tokens: inputTokens, output_tokens: outputTokens } = message.usage;
    const text = message.content.findLast((block) => block.type === 'text')?.text;
    const value = message.stop_reason === 'end_turn' && text ? read(text, schema) : null;
    return { value, model: message.model, inputTokens, outputTokens };
  }
}

function read<Answer>(text: string, schema: AiQuestion<Answer>['schema']): Answer | null {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}
