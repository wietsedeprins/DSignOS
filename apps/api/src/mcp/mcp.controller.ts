import { Readable } from 'node:stream';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Controller, Get, Logger, MethodNotAllowedException, Post, Req, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiExcludeEndpoint,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request as HttpRequest, Response as HttpResponse } from 'express';
import {
  CurrentTenant,
  RequireApiKey,
  RequireFeature,
  type TenantContext,
} from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { MINUTE } from '../identity/tokens.js';
import { ToolsService } from './tools.service.js';

const PER_KEY: Limit = { name: 'mcp-key', max: 120, windowMs: MINUTE };

/**
 * Where an AI assistant of the customer connects, by the Model Context Protocol. Every request stands
 * on its own: there is no session, and the key is checked each time.
 */
@ApiTags('assistant')
@Controller('mcp')
@RequireApiKey()
@RequireFeature('assistants')
export class McpController {
  private readonly logger = new Logger(McpController.name);

  constructor(
    private readonly tools: ToolsService,
    private readonly limiter: RateLimiter,
  ) {}

  @Post()
  @ApiBody({ description: 'A JSON-RPC message of MCP.', schema: { type: 'object' } })
  @ApiOkResponse({ description: 'The answer, as JSON or as a stream of events.' })
  @ApiTooManyRequestsResponse()
  async handle(
    @CurrentTenant() tenant: TenantContext,
    @Req() request: HttpRequest,
    @Res() response: HttpResponse,
  ): Promise<void> {
    await this.limiter.consume(PER_KEY, tenant.apiKeyId ?? '');
    const gone = new AbortController();
    response.on('close', () => gone.abort());
    const handler = createMcpHandler(() => this.tools.serverFor(tenant), {
      onerror: (error) => this.logger.warn(`MCP: ${error.message}`),
    });
    const parsedBody = request.body as unknown;
    try {
      const answer = await handler.fetch(
        new Request('http://api/api/v1/mcp', {
          method: 'POST',
          headers: headersOf(request),
          body: JSON.stringify(parsedBody ?? null),
          signal: gone.signal,
        }),
        { parsedBody },
      );
      response.status(answer.status);
      answer.headers.forEach((value, name) => response.setHeader(name, value));
      if (!answer.body) {
        response.end();
        return;
      }
      const stream = Readable.fromWeb(answer.body);
      stream.on('error', () => response.destroy());
      stream.pipe(response);
      await new Promise((resolve) => response.on('close', resolve));
    } finally {
      await handler.close();
    }
  }

  /** Clients try this to listen for news. There is none, and this answer is what they expect then. */
  @Get()
  @ApiExcludeEndpoint()
  listen(): never {
    throw new MethodNotAllowedException();
  }
}

/** Not the key, because nothing behind this needs it, and not the length, because that can differ. */
function headersOf({ headers }: HttpRequest): Headers {
  const kept = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (/^(accept|content-type|mcp-.+)$/.test(name) && typeof value === 'string') {
      kept.set(name, value);
    }
  }
  return kept;
}
