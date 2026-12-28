import {
  type CreateTenant,
  createTenantSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type StartSupport,
  startSupportSchema,
  type SupportSession,
  supportSessionSchema,
  type Tenant,
  tenantSchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUserParam, RequirePlatformRole } from '../identity/access.js';
import type { AuthenticatedUser } from '../identity/sessions.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { PlatformService } from './platform.service.js';

/** For DSignOS staff only. */
@ApiTags('platform')
@Controller('platform')
@RequirePlatformRole('platform_admin', 'support_agent')
export class PlatformController {
  constructor(
    private readonly platform: PlatformService,
    private readonly tenants: TenantsService,
  ) {}

  @Get('tenants')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(tenantSchema)) })
  listTenants(@Query(pagePipe) query: PageQuery): Promise<Page<Tenant>> {
    return this.platform.listTenants(query);
  }

  @Post('tenants')
  @RequirePlatformRole('platform_admin')
  @ApiZodBody(createTenantSchema)
  @ApiCreatedResponse({
    description: 'Customer created. The owner gets an email.',
    schema: toOpenApiSchema(tenantSchema),
  })
  createTenant(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(createTenantSchema)) body: CreateTenant,
  ): Promise<Tenant> {
    return this.tenants.create(body, user.id);
  }

  @Get('support-sessions')
  @ApiOkResponse({
    description: 'Your own active support sessions.',
    schema: { type: 'array', items: toOpenApiSchema(supportSessionSchema) },
  })
  listSupport(@CurrentUserParam() user: AuthenticatedUser): Promise<SupportSession[]> {
    return this.platform.listSupport(user);
  }

  @Post('support-sessions')
  @ApiZodBody(startSupportSchema)
  @ApiCreatedResponse({
    description: 'Temporary access to one tenant, recorded in its audit log.',
    schema: toOpenApiSchema(supportSessionSchema),
  })
  startSupport(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(startSupportSchema)) body: StartSupport,
  ): Promise<SupportSession> {
    return this.platform.startSupport(user, body);
  }

  @Delete('support-sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse()
  async endSupport(
    @CurrentUserParam() user: AuthenticatedUser,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.platform.endSupport(user, id);
  }
}
