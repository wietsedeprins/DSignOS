import {
  type Page,
  WEBSITE_COOKIE_DAYS,
  type WebsiteEvent,
  websiteEventSchema,
  type WebsiteStats,
  type WebsiteStatsQuery,
  websiteStatsQuerySchema,
  websiteStatsSchema,
  type WebsiteVisit,
  websiteVisitPageSchema,
  type WebsiteVisitorStats,
  websiteVisitorStatsSchema,
  type WebsiteVisitsQuery,
  websiteVisitsQuerySchema,
} from '@dsignos/contracts';
import { Public, toOpenApiSchema } from '@dsignos/server-kit';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequirePlatformRole } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, ZodPipe } from '../validation.js';
import { VisitorsService } from './visitors.service.js';
import { WebsiteService } from './website.service.js';

/** Open to everybody. Apart from what staff can do, because nothing under /platform may be open. */
@ApiTags('website')
@Controller('website')
@Public()
export class WebsiteEventsController {
  constructor(private readonly website: WebsiteService) {}

  /** Comes from visitors, through the web server of the website. */
  @Post('events')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(websiteEventSchema)
  @ApiNoContentResponse()
  async count(
    @Body(new ZodPipe(websiteEventSchema)) event: WebsiteEvent,
    @Headers('user-agent') userAgent = '',
    @Headers('accept-language') acceptLanguage = '',
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.website.count(event, { userAgent, acceptLanguage });
    // The page sets this cookie too. Safari forgets such a cookie after a week, and not this one.
    if (event.type === 'accept') remember(response, event.who.visitor);
    if (event.type === 'refuse') remember(response, 'nee');
  }
}

/** The page has to read it, so it is not HttpOnly. It gives access to nothing. */
const remember = (response: Response, answer: string) =>
  response.cookie('dsignos_cookies', answer, {
    maxAge: WEBSITE_COOKIE_DAYS * 86_400_000,
    sameSite: 'lax',
  });

/** The numbers of the website that sells DSignOS. No customer sees them, and support staff neither. */
@ApiTags('platform')
@Controller('platform/website')
@RequirePlatformRole('platform_admin')
export class PlatformWebsiteController {
  constructor(
    private readonly website: WebsiteService,
    private readonly visitors: VisitorsService,
  ) {}

  @Get('stats')
  @ApiQuery({ name: 'days', required: false, schema: { enum: ['7', '30', '90', '365'] } })
  @ApiOkResponse({ schema: toOpenApiSchema(websiteStatsSchema) })
  stats(
    @Query(new ZodPipe(websiteStatsQuerySchema)) { days }: WebsiteStatsQuery,
  ): Promise<WebsiteStats> {
    return this.website.stats(days);
  }

  @Get('visitors')
  @ApiQuery({ name: 'days', required: false, schema: { enum: ['7', '30', '90', '365'] } })
  @ApiOkResponse({ schema: toOpenApiSchema(websiteVisitorStatsSchema) })
  visitorStats(
    @Query(new ZodPipe(websiteStatsQuerySchema)) { days }: WebsiteStatsQuery,
  ): Promise<WebsiteVisitorStats> {
    return this.visitors.stats(days);
  }

  @Get('visits')
  @ApiPageQuery()
  @ApiQuery({ name: 'visitor', required: false, schema: { type: 'string' } })
  @ApiOkResponse({ schema: toOpenApiSchema(websiteVisitPageSchema) })
  visits(
    @Query(new ZodPipe(websiteVisitsQuerySchema)) query: WebsiteVisitsQuery,
  ): Promise<Page<WebsiteVisit>> {
    return this.visitors.visits(query);
  }
}
