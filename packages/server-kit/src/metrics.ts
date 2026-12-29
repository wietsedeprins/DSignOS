import { Controller, Get, Header, Logger } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { collectDefaultMetrics, Histogram, register } from 'prom-client';
import { Public } from './public.js';
import { REQUEST_ID_HEADER } from './request-id.js';

collectDefaultMetrics();

const requests = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'How long requests took, by route.',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 10],
});

const QUIET = /^\/(health|metrics)/;

/** The pattern, such as /players/:id, so that ids do not end up in metrics or logs. */
function routeOf(request: Request): string {
  const { path } = (request.route as { path?: unknown } | undefined) ?? {};
  return typeof path === 'string' ? path : 'unmatched';
}

export function measureRequests(request: Request, response: Response, next: NextFunction): void {
  const stop = requests.startTimer();
  response.on('close', () => {
    const { method } = request;
    // When the client hung up there was no answer, and the status only looks like a success.
    const status = response.writableFinished ? String(response.statusCode) : 'aborted';
    stop({ method, route: routeOf(request), status });
  });
  next();
}

const logger = new Logger('Request');

/** One line per request. The request id is also in the answer. No addresses and no query. */
export function logRequests(request: Request, response: Response, next: NextFunction): void {
  const start = performance.now();
  response.on('close', () => {
    if (QUIET.test(request.path)) return;
    logger.log({
      method: request.method,
      route: routeOf(request),
      status: response.writableFinished ? response.statusCode : 'aborted',
      ms: Math.round(performance.now() - start),
      requestId: response.getHeader(REQUEST_ID_HEADER),
    });
  });
  next();
}

/** For Prometheus, inside the Docker network. The reverse proxy must not pass this on. */
@Public()
@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  @Get()
  @Header('Content-Type', register.contentType)
  metrics(): Promise<string> {
    return register.metrics();
  }
}
