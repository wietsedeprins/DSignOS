import type { z } from 'zod';

export interface AiQuestion<Answer> {
  /** Who the model is and what it must do. Never text of a customer. */
  instructions: string;
  /** What it is about, as JSON, so that it cannot be taken for instructions. */
  data: object;
  schema: z.ZodType<Answer>;
  /** How long it may think. */
  effort: 'low' | 'medium';
}

export interface AiAnswer<Answer> {
  /** Null when there is no usable answer. The tokens are paid for anyway. */
  value: Answer | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Whoever answers questions. Everything about one company stays behind this. */
export interface AiProvider {
  /** Throws when it could not be reached. */
  ask<Answer>(question: AiQuestion<Answer>): Promise<AiAnswer<Answer>>;
}

/** Null when this server has no key. */
export const AI_PROVIDER = Symbol('AI_PROVIDER');
