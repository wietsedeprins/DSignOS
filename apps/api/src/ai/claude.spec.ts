import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ClaudeProvider } from './claude.js';
import { layoutAnswerSchema } from './layout-answer.js';

const schema = z.object({ texts: z.array(z.string()) });

/** Answers like the real one, without the internet. */
function claude(message: object, status = 200) {
  const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const provider = new ClaudeProvider('test-key', {
    fetch: async (input, init) => {
      const { url, headers } = new Request(input, init);
      requests.push({ url, headers, body: JSON.parse(init?.body as string) as never });
      return Promise.resolve(Response.json(message, { status }));
    },
  });
  return { provider, requests };
}

const message = (text: string, changes: object = {}) => ({
  ...{ id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6' },
  content: [
    { type: 'thinking', thinking: '', signature: 'x' },
    { type: 'text', text },
  ],
  ...{ stop_reason: 'end_turn', usage: { input_tokens: 12, output_tokens: 34 }, ...changes },
});
const question = {
  ...{ instructions: 'Translate.', data: { texts: ['Hallo'] }, effort: 'low' as const },
  schema,
};

describe('Claude', () => {
  it('gets the instructions apart from the text of a customer, and must answer in this shape', async () => {
    const { provider, requests } = claude(message('{"texts":["Hello"]}'));
    expect(await provider.ask(question)).toEqual({
      ...{ value: { texts: ['Hello'] }, model: 'claude-opus-5-6' },
      ...{ inputTokens: 12, outputTokens: 34 },
    });
    const [request] = requests;
    expect(request?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request?.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(request?.headers.get('authorization')).toBe('Bearer test-key');
    expect(request?.body).toMatchObject({
      ...{ model: 'claude-opus-5-6', system: 'Translate.', fallbacks: 'default' },
      messages: [{ role: 'user', content: '{"texts":["Hallo"]}' }],
      output_config: { effort: 'low', format: { type: 'json_schema' } },
    });
  });

  it.each([
    ['was cut off', message('{"texts":["Hel', { stop_reason: 'max_tokens' })],
    ['was refused', message('{"texts":[]}', { stop_reason: 'refusal' })],
    ['is not in the right shape', message('{"text":"Hello"}')],
    ['is no JSON', message('Hello')],
    ['is empty', message('', { content: [] })],
  ])('gives nothing when the answer %s, but counts it', async (_, answer) => {
    const { provider } = claude(answer);
    expect(await provider.ask(question)).toMatchObject({ value: null, outputTokens: 34 });
  });

  it('fails when it does not accept the key', async () => {
    const error = { type: 'error', error: { type: 'authentication_error', message: 'no' } };
    await expect(claude(error, 401).provider.ask(question)).rejects.toThrow();
  });

  it('can describe a layout without words that its schema does not know', async () => {
    const { provider, requests } = claude(message('{}'));
    await provider.ask({ ...question, schema: layoutAnswerSchema });
    const sent = JSON.stringify(requests[0]?.body.output_config);
    expect(sent).toContain('"anyOf"');
    expect(sent).not.toMatch(/"(oneOf|nullable|minimum|maximum|maxLength)"/);
  });
});
