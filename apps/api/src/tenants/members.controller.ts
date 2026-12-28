import {
  type AddMember,
  addMemberSchema,
  type Member,
  memberSchema,
  type Page,
  type PageQuery,
  pageSchema,
  type UpdateMember,
  updateMemberSchema,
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
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTenant, RequirePermission, type TenantContext } from '../identity/access.js';
import { ApiPageQuery, ApiZodBody, idPipe, pagePipe, ZodPipe } from '../validation.js';
import { MembersService } from './members.service.js';

@ApiTags('members')
@Controller('members')
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  @RequirePermission('members:read')
  @ApiPageQuery()
  @ApiOkResponse({ schema: toOpenApiSchema(pageSchema(memberSchema)) })
  list(
    @CurrentTenant() { tenantId }: TenantContext,
    @Query(pagePipe) query: PageQuery,
  ): Promise<Page<Member>> {
    return this.members.list(tenantId, query);
  }

  @Post()
  @RequirePermission('members:manage')
  @ApiZodBody(addMemberSchema)
  @ApiCreatedResponse({
    description: 'Member added. A new account gets an email with a link to choose a password.',
    schema: toOpenApiSchema(memberSchema),
  })
  add(
    @CurrentTenant() tenant: TenantContext,
    @Body(new ZodPipe(addMemberSchema)) body: AddMember,
  ): Promise<Member> {
    return this.members.add(tenant, body);
  }

  @Patch(':userId')
  @RequirePermission('members:manage')
  @ApiZodBody(updateMemberSchema)
  @ApiOkResponse({ schema: toOpenApiSchema(memberSchema) })
  changeRole(
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', idPipe) userId: string,
    @Body(new ZodPipe(updateMemberSchema)) { role }: UpdateMember,
  ): Promise<Member> {
    return this.members.changeRole(tenant, userId, role);
  }

  @Delete(':userId')
  @RequirePermission('members:manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Membership removed. The account itself stays.' })
  async remove(
    @CurrentTenant() tenant: TenantContext,
    @Param('userId', idPipe) userId: string,
  ): Promise<void> {
    await this.members.remove(tenant, userId);
  }
}
