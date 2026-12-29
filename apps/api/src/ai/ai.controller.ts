import {
  type AiStatus,
  aiStatusSchema,
  type DescribeLayout,
  describeLayoutSchema,
  type LayoutProposal,
  layoutProposalSchema,
  type RewriteTexts,
  rewriteTextsSchema,
  type RewrittenTexts,
  rewrittenTextsSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { applyDecorators, Body, Controller, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadGatewayResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { AiService } from './ai.service.js';
import { LayoutWriter } from './layout-writer.service.js';
import { TextWriter } from './text-writer.service.js';

const ApiAiProblems = () =>
  applyDecorators(
    ApiTooManyRequestsResponse({
      description: 'Too fast, or AI_USED_UP: nothing left this month.',
    }),
    ApiBadGatewayResponse({ description: 'AI_FAILED: no usable answer.' }),
    ApiServiceUnavailableResponse({ description: 'AI_OFF: this server has no key.' }),
  );

/** Help with making content. It only proposes: nothing here changes what a customer has. */
@ApiTags('ai')
@Controller('ai')
@RequirePermission('content:manage')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly layouts: LayoutWriter,
    private readonly texts: TextWriter,
  ) {}

  @Get()
  @ApiOkResponse({ schema: toOpenApiSchema(aiStatusSchema) })
  status(@CurrentTenant() { tenantId }: TenantContext): Promise<AiStatus> {
    return this.ai.status(tenantId);
  }

  @Post('layouts')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(describeLayoutSchema)
  @ApiOkResponse({
    description: 'A proposal. To keep it, send it to POST /layouts.',
    schema: toOpenApiSchema(layoutProposalSchema),
  })
  @ApiAiProblems()
  describeLayout(
    @CurrentTenant() { tenantId }: TenantContext,
    @Body(new ZodPipe(describeLayoutSchema)) body: DescribeLayout,
  ): Promise<LayoutProposal> {
    return this.layouts.propose(tenantId, body);
  }

  @Post('texts')
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(rewriteTextsSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(rewrittenTextsSchema) })
  @ApiAiProblems()
  rewriteTexts(
    @CurrentTenant() { tenantId }: TenantContext,
    @Body(new ZodPipe(rewriteTextsSchema)) body: RewriteTexts,
  ): Promise<RewrittenTexts> {
    return this.texts.rewrite(tenantId, body);
  }
}
