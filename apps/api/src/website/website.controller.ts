import {
  type WebsiteEvent,
  websiteEventSchema,
  type WebsiteStats,
  type WebsiteStatsQuery,
  websiteStatsQuerySchema,
  websiteStatsSchema,
} from '@dsignos/contracts';
import { Public, toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import { RequirePlatformRole } from '../identity/access.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { WebsiteService } from './website.service.js';

/** The numbers of the website that sells DSignOS. No customer sees them, and support staff neither. */
@ApiTags('platform')
@Controller('platform/website')
@RequirePlatformRole('platform_admin')
export class WebsiteController {
  constructor(private readonly website: WebsiteService) {}

  /** Comes from visitors, through the web server of the website. */
  @Public()
  @Post('events')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(websiteEventSchema)
  @ApiNoContentResponse()
  async count(
    @Body(new ZodPipe(websiteEventSchema)) event: WebsiteEvent,
    @Headers('user-agent') userAgent = '',
  ): Promise<void> {
    await this.website.count(event, userAgent);
  }

  @Get('stats')
  @ApiQuery({ name: 'days', required: false, schema: { enum: ['7', '30', '90', '365'] } })
  @ApiOkResponse({ schema: toOpenApiSchema(websiteStatsSchema) })
  stats(
    @Query(new ZodPipe(websiteStatsQuerySchema)) { days }: WebsiteStatsQuery,
  ): Promise<WebsiteStats> {
    return this.website.stats(days);
  }
}
