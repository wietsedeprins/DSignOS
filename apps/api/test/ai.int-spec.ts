import type { AiStatus, AiUsage, LayoutProposal, RewrittenTexts } from '@dsignos/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AiAnswer, AiProvider, AiQuestion } from '../src/ai/ai-provider.js';
import { createOwner } from './support/device.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

/** Answers what the test wants, and remembers what was asked. */
class FakeAi implements AiProvider {
  asked: AiQuestion<unknown>[] = [];
  answer: (question: AiQuestion<unknown>) => unknown = () => null;

  async ask<Answer>(question: AiQuestion<Answer>): Promise<AiAnswer<Answer>> {
    this.asked.push(question);
    const value = (await this.answer(question)) as Answer | null;
    return { value, model: 'fake', inputTokens: 100, outputTokens: 20 };
  }
}

const LIMIT = 3;
const ai = new FakeAi();
let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start({ aiProvider: ai, env: { AI_MONTHLY_REQUESTS: LIMIT } });
});
afterAll(() => harness.stop());
beforeEach(() => {
  ai.asked = [];
  ai.answer = ({ data }) => data;
});

const status = (client: Client) => bodyOf<AiStatus>(client.get('/ai').expect(200));
const improve = { texts: ['Hallo'], task: { type: 'improve' }, maxLength: 100 };
const wish = { description: 'Een bord met de dagsoep', width: 1920, height: 1080 };

describe('a layout from a description', () => {
  const box = { name: 'Titel', x: 100, y: 100, width: 1700, height: 300 };
  const title = {
    ...{ type: 'text', ...box, text: 'Dagsoep', font: 'heading', size: 150, bold: true },
    ...{ italic: false, color: '#ffffff', align: 'left', vertical: 'middle' },
  };

  it('is a proposal in the house style, that can be saved like any other', async () => {
    const { owner, tenantId } = await createOwner(harness);
    const logoId = await harness.readyMedia(tenantId);
    const style = { colors: ['#224466'], logoId, headingFont: 'oswald', bodyFont: 'lora' };
    await owner.put('/brand', style).expect((answer) => expect(answer.status).toBeLessThan(300));
    const appId = await harness.newApp(owner);
    ai.answer = () => ({
      ...{ name: 'Soepbord', background: '#224466' },
      parts: [
        { type: 'place', ...box, y: 500, height: 500, fit: 'cover', app: 'app-1' },
        { type: 'logo', ...box, x: 1500, width: 300 },
        title,
      ],
    });
    const proposal = await bodyOf<LayoutProposal>(owner.post('/ai/layouts', wish).expect(200));
    expect(proposal).toMatchObject({
      ...{ name: 'Soepbord', background: '#224466', width: 1920, height: 1080 },
      zones: [
        { content: { type: 'app', app: { id: appId } } },
        { content: { type: 'media', media: { id: logoId } } },
        { content: { type: 'text', text: 'Dagsoep', font: 'oswald' } },
      ],
    });
    expect(ai.asked[0]?.data).toMatchObject({
      ...{ description: wish.description, colors: ['#224466'], hasLogo: true },
      apps: [{ id: 'app-1', name: 'Klok', kind: 'clock' }],
    });
    // What a customer writes never becomes an instruction.
    expect(ai.asked[0]?.instructions).not.toContain('dagsoep');
    // Nothing is saved until somebody wants it.
    expect((await owner.get('/layouts').expect(200)).body).toMatchObject({ items: [] });
  });

  it('knows nothing of another customer', async () => {
    const [{ owner }, other] = [await createOwner(harness), await createOwner(harness)];
    await harness.newApp(other.owner);
    ai.answer = () => ({ name: 'X', background: '#000000', parts: [title] });
    await owner.post('/ai/layouts', wish).expect(200);
    expect(ai.asked[0]?.data).toMatchObject({ apps: [], hasLogo: false });
  });

  it('fails when nothing is left of the answer', async () => {
    const { owner } = await createOwner(harness);
    ai.answer = () => ({ name: 'X', background: '#000000', parts: [] });
    const body = await bodyOf(owner.post('/ai/layouts', wish).expect(502));
    expect(body).toMatchObject({ error: { code: 'AI_FAILED' } });
    await owner.post('/ai/layouts', { ...wish, description: 'kort' }).expect(400);
  });
});

describe('texts', () => {
  it('come back in order, with a warning when a number changed', async () => {
    const { owner } = await createOwner(harness);
    ai.answer = () => ({ texts: ['Soup of the day € 5.40', ' Open until 6 pm '] });
    const answer = await bodyOf<RewrittenTexts>(
      owner
        .post('/ai/texts', {
          ...{ texts: ['Dagsoep € 4,50', 'Open tot 6 uur'], maxLength: 100 },
          task: { type: 'translate', language: 'en' },
        })
        .expect(200),
    );
    expect(answer.texts).toEqual([
      { text: 'Soup of the day € 5.40', numbersDiffer: true },
      { text: 'Open until 6 pm', numbersDiffer: false },
    ]);
    expect(ai.asked[0]?.instructions).toContain('into English');
  });

  it.each([
    ['misses one', []],
    ['is too long', ['x'.repeat(101)]],
    ['is empty', [' ']],
  ])('are refused when the answer %s', async (_, texts) => {
    const { owner } = await createOwner(harness);
    ai.answer = () => ({ texts });
    await owner.post('/ai/texts', improve).expect(502);
  });

  it('are for members that make content', async () => {
    const { tenantId } = await createOwner(harness);
    const viewer = await harness.member(tenantId, 'viewer');
    await viewer.post('/ai/texts', improve).expect(403);
    await viewer.get('/ai').expect(403);
    expect(ai.asked).toEqual([]);
  });
});

describe('the limit of a month', () => {
  it('holds, also when everything is asked at once, for this customer only', async () => {
    const [{ owner }, other] = [await createOwner(harness), await createOwner(harness)];
    const answers = await Promise.all(
      Array.from({ length: LIMIT + 2 }, () => owner.post('/ai/texts', improve)),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 200, 200, 429, 429]);
    expect(answers.find((answer) => answer.status === 429)?.body).toMatchObject({
      error: { code: 'AI_USED_UP' },
    });
    expect(ai.asked).toHaveLength(LIMIT);
    expect(await status(owner)).toEqual({
      ...{ available: true, usedThisMonth: LIMIT, monthlyLimit: LIMIT },
    });
    expect(await status(other.owner)).toMatchObject({ usedThisMonth: 0 });
  });

  it('starts again in a new month', async () => {
    const { owner, tenantId } = await createOwner(harness);
    await harness.db.aiRequest.createMany({
      data: Array.from({ length: LIMIT }, () => ({
        ...{ tenantId, kind: 'text', status: 'done', createdAt: new Date('2026-01-31T23:59:59Z') },
      })),
    });
    await owner.post('/ai/texts', improve).expect(200);
  });

  it('counts an answer that was no use, but not a provider that did not answer', async () => {
    const { owner } = await createOwner(harness);
    ai.answer = () => {
      throw new Error('No connection');
    };
    await owner.post('/ai/texts', improve).expect(502);
    expect(await status(owner)).toMatchObject({ usedThisMonth: 0 });
    ai.answer = () => null;
    await owner.post('/ai/texts', improve).expect(502);
    expect(await status(owner)).toMatchObject({ usedThisMonth: 1 });
  });

  it('comes with a limit per minute', async () => {
    const { owner } = await createOwner(harness);
    ai.answer = () => {
      throw new Error('No connection');
    };
    for (let request = 0; request < 10; request++) await owner.post('/ai/texts', improve);
    const body = await bodyOf(owner.post('/ai/texts', improve).expect(429));
    expect(body).not.toMatchObject({ error: { code: 'AI_USED_UP' } });
    expect(ai.asked).toHaveLength(10);
  });
});

it('shows platform admins what each customer used, without what they wrote', async () => {
  const { owner, tenantId } = await createOwner(harness);
  await owner.post('/ai/texts', improve).expect(200);
  await owner.post('/ai/texts', improve).expect(200);
  const admin = await harness.staff('platform_admin');
  const month = new Date().toISOString().slice(0, 7);
  const usage = await bodyOf<AiUsage>(admin.get(`/platform/ai-usage?month=${month}`).expect(200));
  expect(usage.filter(({ tenant }) => tenant.id === tenantId)).toEqual([
    { tenant: { id: tenantId, name: 'Test' }, requests: 2, inputTokens: 200, outputTokens: 40 },
  ]);
  expect((await admin.get('/platform/ai-usage?month=2001-01')).body).toEqual([]);
  await admin.get('/platform/ai-usage?month=2026-13').expect(400);
  await owner.get(`/platform/ai-usage?month=${month}`).expect(403);
});

it('is off without a key', async () => {
  const without = await Harness.start();
  try {
    const { owner } = await createOwner(without);
    expect(await status(owner)).toMatchObject({ available: false });
    const body = await bodyOf(owner.post('/ai/texts', improve).expect(503));
    expect(body).toMatchObject({ error: { code: 'AI_OFF' } });
  } finally {
    await without.stop();
  }
});
