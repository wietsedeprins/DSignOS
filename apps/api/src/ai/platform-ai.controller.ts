import {
  type AiUsage,
  type AiUsageQuery,
  aiUsageQuerySchema,
  aiUsageSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { RequirePlatformRole } from '../identity/access.js';
import { ZodPipe } from '../validation.js';
import { AiService } from './ai.service.js';

@ApiTags('platform billing')
@Controller('platform/ai-usage')
@RequirePlatformRole('platform_admin')
export class PlatformAiController {
  constructor(private readonly ai: AiService) {}

  /** What customers asked of the AI provider, which sends its bill to DSignOS. */
  @Get()
  @ApiQuery({ name: 'month', required: true, schema: { type: 'string', example: '2027-01' } })
  @ApiOkResponse({ schema: toOpenApiSchema(aiUsageSchema) })
  usage(@Query(new ZodPipe(aiUsageQuerySchema)) { month }: AiUsageQuery): Promise<AiUsage> {
    return this.ai.usage(month);
  }
}
