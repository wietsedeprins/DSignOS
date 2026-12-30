import { randomUUID } from 'node:crypto';
import type { PlatformRole, TenantRole } from '@dsignos/contracts';
import { INVOICE_PROVIDER, type InvoiceProvider } from '@dsignos/billing';
import { hashPassword, type PrismaClient } from '@dsignos/database';
import { configureHttp, type Mail, Mailer, MediaQueue, parseEnv, REDIS } from '@dsignos/server-kit';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import request, { type Test as SuperTest } from 'supertest';
import type { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AI_PROVIDER, type AiProvider } from '../../src/ai/ai-provider.js';
import { AppModule } from '../../src/app.module.js';
import { DATABASE } from '../../src/database.js';
import { type ApiEnv, apiEnvSchema } from '../../src/env.js';
import { configureRoutes } from '../../src/routes.js';

export const PASSWORD = 'correct horse battery';
const passwordHash = hashPassword(PASSWORD);

export interface Account {
  id: string;
  email: string;
}

/** Sends requests like a browser on the dashboard: with cookies, Origin and a chosen tenant. */
export class Client {
  cookies = new Map<string, string>();
  tenantId?: string;

  constructor(
    private readonly app: INestApplication<App>,
    private readonly origin: string,
    /** Each client has its own address, so tests do not use up each other's rate limits. */
    readonly ip = `10.${byte()}.${byte()}.${byte()}`,
  ) {}

  get = (path: string) => this.send('get', path);
  post = (path: string, body?: object) => this.send('post', path, body);
  put = (path: string, body?: object) => this.send('put', path, body);
  patch = (path: string, body?: object) => this.send('patch', path, body);
  delete = (path: string) => this.send('delete', path);

  /** For a request that adds something that must not be added twice. */
  postOnce = (path: string, body: object, key: string = randomUUID()) =>
    this.send('post', path, body).set('Idempotency-Key', key);

  inTenant(tenantId: string): Client {
    const client = new Client(this.app, this.origin, this.ip);
    client.cookies = this.cookies;
    client.tenantId = tenantId;
    return client;
  }

  private send(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, body?: object) {
    const call: SuperTest = request(this.app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('Origin', this.origin)
      .set('X-Forwarded-For', this.ip)
      .set('Cookie', [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; '));
    if (this.tenantId) call.set('X-Tenant-Id', this.tenantId);
    call.on('response', (response: { headers: Record<string, unknown> }) => {
      for (const header of (response.headers['set-cookie'] ?? []) as string[]) {
        const [pair = ''] = header.split(';');
        const [name = '', value = ''] = pair.split('=');
        if (value) this.cookies.set(name, value);
        else this.cookies.delete(name);
      }
    });
    return body ? call.send(body) : call;
  }
}

/** Awaits a request, including its `expect` calls, and gives its body the type of the contract. */
export const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffcc00', background: null };
export const CLOCK = {
  ...{ name: 'Klok', type: 'clock' },
  settings: {
    ...{ ...LOOK, face: 'digital', show: 'both', seconds: false, timezone: null, title: '' },
  },
};

export async function bodyOf<T>(call: PromiseLike<{ body: unknown }>): Promise<T> {
  return (await call).body as T;
}

function byte(): number {
  return Math.floor(Math.random() * 256);
}

export class Harness {
  readonly mails: Mail[] = [];

  private constructor(
    readonly app: INestApplication<App>,
    readonly db: PrismaClient,
    readonly origin: string,
  ) {}

  static async start(
    options: {
      realMail?: boolean;
      invoiceProvider?: InvoiceProvider | null;
      aiProvider?: AiProvider | null;
      env?: Partial<ApiEnv>;
    } = {},
  ): Promise<Harness> {
    const env = {
      ...parseEnv(apiEnvSchema, process.env),
      TRUSTED_PROXIES: 1,
      // Test files run side by side, and `stop` empties the queue.
      QUEUE_PREFIX: `test-${randomUUID()}`,
      ...options.env,
    };
    const module = await Test.createTestingModule({ imports: [AppModule.forRoot(env)] })
      // Never the real one, whatever key a developer has.
      .overrideProvider(INVOICE_PROVIDER)
      .useValue(options.invoiceProvider ?? null)
      .overrideProvider(AI_PROVIDER)
      .useValue(options.aiProvider ?? null)
      .compile();
    const app = module.createNestApplication<INestApplication<App>>();
    configureHttp(app);
    configureRoutes(app, env);
    await app.init();
    const harness = new Harness(app, app.get<PrismaClient>(DATABASE), env.WEB_ORIGIN);
    if (!options.realMail) {
      vi.spyOn(app.get(Mailer), 'send').mockImplementation((mail) => void harness.mails.push(mail));
    }
    // The Redis connection opens in the background.
    await vi.waitFor(() => app.get<Redis>(REDIS).ping(), { timeout: 5_000 });
    return harness;
  }

  client(ip?: string): Client {
    return new Client(this.app, this.origin, ip);
  }

  async createUser(platformRole: PlatformRole = 'user'): Promise<Account> {
    const email = `${randomUUID()}@example.test`;
    return this.db.user.create({
      data: { email, displayName: 'Test', platformRole, passwordHash: await passwordHash },
    });
  }

  async login({ email }: Account): Promise<Client> {
    const client = this.client();
    await client.post('/auth/login', { email, password: PASSWORD }).expect(204);
    return client;
  }

  async createTenant(): Promise<string> {
    const { id } = await this.db.tenant.create({ data: { name: 'Test', slug: randomUUID() } });
    return id;
  }

  /** A new user with this role in the tenant, logged in and with the tenant selected. */
  async member(tenantId: string, role: TenantRole): Promise<Client & { account: Account }> {
    const account = await this.createUser();
    await this.db.tenantMembership.create({ data: { tenantId, userId: account.id, role } });
    const client = (await this.login(account)).inTenant(tenantId);
    return Object.assign(client, { account });
  }

  /** Staff that have passed the second step. */
  async staff(role: PlatformRole): Promise<Client & { account: Account }> {
    const account = await this.createUser(role);
    const client = await this.login(account);
    await this.passSecondStep(account.id);
    return Object.assign(client, { account });
  }

  /** As if everybody who is logged in to this account had used an authenticator app. */
  async passSecondStep(userId: string): Promise<void> {
    await this.db.user.update({
      where: { id: userId },
      data: { mfaSecret: 'not used', mfaEnabledAt: new Date() },
    });
    await this.db.session.updateMany({ where: { userId }, data: { mfaVerified: true } });
  }

  /** Media as the worker leaves it, but without files in storage. */
  async readyMedia(tenantId: string, data: object = {}): Promise<string> {
    const id = randomUUID();
    await this.db.mediaAsset.create({
      data: {
        ...{ id, tenantId, name: 'Menu', mimeType: 'image/png', status: 'ready' },
        ...{ sizeBytes: 100, width: 1920, height: 1080 },
        sha256: id.replaceAll('-', '').repeat(2),
        ...data,
      },
    });
    return id;
  }

  /** The token from the newest mail to this address. Mail is sent in the background. */
  /** A clock, or another app with these settings, that screens can show. */
  async newApp(client: Client, changes: object = {}): Promise<string> {
    const { id } = await bodyOf<{ id: string }>(
      client.post('/apps', { ...CLOCK, ...changes }).expect(201),
    );
    // A menu can only be published after its products.
    if ('type' in changes && ['menu', 'catalog'].includes(String(changes.type))) {
      await client.post('/catalog/publish').expect(204);
    }
    await client.post(`/apps/${id}/publish`).expect(200);
    return id;
  }

  async tokenFor(email: string): Promise<string> {
    return vi.waitFor(() => {
      const mail = this.mails.findLast(({ to }) => to === email);
      const token = /#([\w-]+)/.exec(mail?.text ?? '')?.[1];
      if (!token) throw new Error('No link was mailed');
      return token;
    });
  }

  async stop(): Promise<void> {
    await this.app.get(MediaQueue).queue.obliterate({ force: true });
    await this.app.close();
  }
}
