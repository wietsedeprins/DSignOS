import {
  type CurrentUser,
  currentUserSchema,
  type LoginRequest,
  loginRequestSchema,
  type PasswordResetConfirm,
  passwordResetConfirmSchema,
  type PasswordResetRequest,
  passwordResetRequestSchema,
} from '@dsignos/contracts';
import { Public, toOpenApiSchema } from '@dsignos/server-kit';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Ip,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { API_ENV, type ApiEnv } from '../env.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { CurrentUserParam, RequireLogin } from './access.js';
import { AuthService } from './auth.service.js';
import { clearSessionCookies, readSessionCookies, setSessionCookies } from './cookies.js';
import type { AuthenticatedUser } from './sessions.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly auth: AuthService,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(loginRequestSchema)
  @ApiNoContentResponse({ description: 'Logged in. Sets the session cookies.' })
  @ApiTooManyRequestsResponse({ description: 'Too many attempts.' })
  async login(
    @Body(new ZodPipe(loginRequestSchema)) body: LoginRequest,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    setSessionCookies(response, this.env, await this.auth.login(body, ip));
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'Replaces both session cookies. 409 means that another tab did this a moment ago: just repeat the original request.',
  })
  async refresh(
    @Req() request: Request,
    @Ip() ip: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const { refresh } = readSessionCookies(request, this.env);
    setSessionCookies(response, this.env, await this.auth.refresh(refresh, ip));
  }

  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({ description: 'Ends the session, if there is one.' })
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    await this.auth.logout(readSessionCookies(request, this.env).refresh);
    clearSessionCookies(response, this.env);
  }

  @Get('me')
  @RequireLogin()
  @ApiOkResponse({
    description: 'The logged-in user and the organisations they belong to.',
    schema: toOpenApiSchema(currentUserSchema),
  })
  me(@CurrentUserParam() user: AuthenticatedUser): Promise<CurrentUser> {
    return this.auth.describe(user);
  }

  @Post('password-reset')
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiZodBody(passwordResetRequestSchema)
  @ApiAcceptedResponse({ description: 'Sends a link if the account exists. Never says whether.' })
  @ApiTooManyRequestsResponse({ description: 'Too many attempts.' })
  async requestPasswordReset(
    @Body(new ZodPipe(passwordResetRequestSchema)) { email }: PasswordResetRequest,
    @Ip() ip: string,
  ): Promise<void> {
    await this.auth.requestPasswordReset(email, ip);
  }

  @Post('password-reset/confirm')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(passwordResetConfirmSchema)
  @ApiNoContentResponse({ description: 'Password changed. Every session of the user has ended.' })
  @ApiTooManyRequestsResponse({ description: 'Too many attempts.' })
  async confirmPasswordReset(
    @Body(new ZodPipe(passwordResetConfirmSchema)) body: PasswordResetConfirm,
    @Ip() ip: string,
  ): Promise<void> {
    await this.auth.confirmPasswordReset(body, ip);
  }
}
