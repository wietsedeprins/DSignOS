import { errorEnvelopeSchema, livenessSchema } from '@dsignos/contracts';
import { Body, Controller, Get, type INestApplication, Logger, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureHttp } from './bootstrap.js';
import { HealthController } from './health.module.js';
import { HealthService } from './health.service.js';

const readiness = vi.fn();

@Controller('demo')
class DemoController {
  @Get('crash')
  crash(): never {
    throw new Error('password=hunter2');
  }

  @Post()
  echo(@Body() body: unknown): unknown {
    return body;
  }
}

describe('HTTP behaviour shared by the services', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      controllers: [DemoController, HealthController],
      providers: [{ provide: HealthService, useValue: { serviceName: 'demo', readiness } }],
    }).compile();
    app = module.createNestApplication();
    configureHttp(app);
    await app.init();
  });
  afterAll(() => app.close());

  it('answers an unknown route with the envelope and a matching request id', async () => {
    const response = await request(app.getHttpServer()).get('/nope').expect(404);
    const { error } = errorEnvelopeSchema.parse(response.body);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.requestId).toBe(response.headers['x-request-id']);
    expect(error.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('hides the reason of an unexpected error', async () => {
    const response = await request(app.getHttpServer()).get('/demo/crash').expect(500);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(response.text).not.toContain('hunter2');
  });

  it('reports malformed JSON as a client error', async () => {
    const response = await request(app.getHttpServer())
      .post('/demo')
      .set('Content-Type', 'application/json')
      .send('{"broken')
      .expect(400);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe('BAD_REQUEST');
  });

  it('reports liveness without checking dependencies', async () => {
    const response = await request(app.getHttpServer()).get('/health').expect(200);
    expect(livenessSchema.parse(response.body)).toEqual({ status: 'ok', service: 'demo' });
    expect(readiness).not.toHaveBeenCalled();
  });

  it.each([
    ['ready', 200],
    ['not_ready', 503],
  ])('answers readiness "%s" with %i', async (status, code) => {
    readiness.mockResolvedValueOnce({ status });
    const response = await request(app.getHttpServer()).get('/health/ready').expect(code);
    expect(response.body).toEqual({ status });
  });
});
