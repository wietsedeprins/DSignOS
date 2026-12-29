import {
  type CurrentUser,
  currentUserSchema,
  type LoginRequest,
  type MfaCode,
  mfaCodeSchema,
  type MfaPassword,
  mfaPasswordSchema,
  type MfaRecovery,
  mfaRecoverySchema,
  type MfaSetup,
  mfaSetupSchema,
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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { API_ENV, type ApiEnv } from '../env.js';
import { ApiZodBody, ZodPipe } from '../validation.js';
import { CurrentUserParam, RequireLogin } from './access.js';
import { AuthService } from './auth.service.js';
import { clearSessionCookies, readSessionCookies, setSessionCookies } from './cookies.js';
import { MfaService } from './mfa.service.js';
import type { AuthenticatedUser } from './sessions.service.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
  ) {}

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(loginRequestSchema)
  @ApiNoContentResponse({ description: 'Logged in. Sets the session cookies.' })
  @ApiUnauthorizedResponse({
    description:
      'Wrong password or code. With error code MFA_REQUIRED only the code is missing: send all again with it.',
  })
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

  @Post('mfa/setup')
  @RequireLogin()
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(mfaPasswordSchema)
  @ApiOkResponse({
    description: 'A new key for an authenticator app. It counts after mfa/enable.',
    schema: toOpenApiSchema(mfaSetupSchema),
  })
  setUpMfa(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(mfaPasswordSchema)) { password }: MfaPassword,
  ): Promise<MfaSetup> {
    return this.mfa.setUp(user, password);
  }

  @Post('mfa/enable')
  @RequireLogin()
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(mfaCodeSchema)
  @ApiOkResponse({
    description: 'On. Every other login of the user has ended.',
    schema: toOpenApiSchema(mfaRecoverySchema),
  })
  enableMfa(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(mfaCodeSchema)) { code }: MfaCode,
  ): Promise<MfaRecovery> {
    return this.mfa.enable(user, code);
  }

  @Post('mfa/recovery-codes')
  @RequireLogin()
  @HttpCode(HttpStatus.OK)
  @ApiZodBody(mfaCodeSchema)
  @ApiOkResponse({
    description: 'New recovery codes. The old ones no longer work.',
    schema: toOpenApiSchema(mfaRecoverySchema),
  })
  renewRecoveryCodes(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(mfaCodeSchema)) { code }: MfaCode,
  ): Promise<MfaRecovery> {
    return this.mfa.renewRecoveryCodes(user, code);
  }

  @Post('mfa/disable')
  @RequireLogin()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiZodBody(mfaCodeSchema)
  @ApiNoContentResponse({ description: 'Off. Staff cannot do this.' })
  async disableMfa(
    @CurrentUserParam() user: AuthenticatedUser,
    @Body(new ZodPipe(mfaCodeSchema)) { code }: MfaCode,
  ): Promise<void> {
    await this.mfa.disable(user, code);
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
