import {
  type ApiKey,
  apiKeysSchema,
  type CreateApiKey,
  createApiKeySchema,
  type CreatedApiKey,
  createdApiKeySchema,
} from '@dsignos/contracts';
import { toOpenApiSchema } from '@dsignos/server-kit';
import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentTenant,
  RequirePermission,
  type TenantContext,
  RequireFeature,
} from '../identity/access.js';
import { ApiZodBody, idPipe, ZodPipe } from '../validation.js';
import { ApiKeysService } from './api-keys.service.js';

@ApiTags('api keys')
@Controller('api-keys')
@RequirePermission('api-keys:manage')
export class ApiKeysController {
  constructor(private readonly keys: ApiKeysService) {}

  /** Of the whole organisation, also those that no longer work because their time is over. */
  @Get()
  @ApiOkResponse({ schema: toOpenApiSchema(apiKeysSchema) })
  list(@CurrentTenant() { tenantId }: TenantContext): Promise<ApiKey[]> {
    return this.keys.list(tenantId);
  }

  @Post()
  @RequireFeature('assistants')
  @ApiZodBody(createApiKeySchema)
  @ApiCreatedResponse({
    description: 'The only answer that ever holds the key itself.',
    schema: toOpenApiSchema(createdApiKeySchema),
  })
  @ApiConflictResponse({ description: 'There are too many keys already.' })
  create(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(createApiKeySchema)) body: CreateApiKey,
  ): Promise<CreatedApiKey> {
    return this.keys.create(tenant, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'The key stops at once.' })
  async revoke(
    @CurrentTenant() tenant: TenantContext,
    @Param('id', idPipe) id: string,
  ): Promise<void> {
    await this.keys.revoke(tenant, id);
  }
}
