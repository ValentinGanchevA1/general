import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';

import type { LoginResponse, AuthTokens, AuthenticatedUser, AgeEligibilityStatus, ForgotPasswordResponse, ResetPasswordResponse, UgcTermsAcceptanceStatus } from '@g88/shared';

import { AuthService } from './auth.service';
import { AdultEligibilityService } from './adult-eligibility.service';
import { UgcTermsAcceptanceService } from './ugc-terms-acceptance.service';
import { PasswordResetService } from './password-reset.service';
import { JwtAuthGuard } from './jwt-auth.guard';
import { SkipAdultEligibility } from './age-eligibility.decorator';
import { CurrentUser } from './current-user.decorator';
import { AcceptUgcTermsDto, AgeCompletionDto, ForgotPasswordDto, ResetPasswordDto, GoogleOAuthDto, LoginDto, LogoutDto, RefreshDto, RegisterDto } from './dto';
import {
  assertTrustedWebAuthRequest,
  clearWebRefreshCookie,
  optionalWebRefreshToken,
  requireWebRefreshToken,
  setWebRefreshCookie,
  toWebAccessToken,
  type WebAccessTokenResponse,
  type WebLoginResponse,
} from './web-auth';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly recovery: PasswordResetService,
    private readonly adultEligibility: AdultEligibilityService,
    private readonly ugcTermsAcceptance: UgcTermsAcceptanceService,
  ) {}

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async forgotPassword(@Body() dto: ForgotPasswordDto): Promise<ForgotPasswordResponse> {
    return this.recovery.request(dto.email);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async resetPassword(@Body() dto: ResetPasswordDto): Promise<ResetPasswordResponse> {
    return this.recovery.reset(dto);
  }

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(@Body() dto: RegisterDto): Promise<LoginResponse> {
    return this.auth.register(dto.email, dto.password, dto.displayName, dto.dateOfBirth);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async login(@Body() dto: LoginDto): Promise<LoginResponse> {
    return this.auth.login(dto.email, dto.password);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async refresh(@Body() dto: RefreshDto): Promise<AuthTokens> {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipThrottle()
  async logout(@Body() dto: LogoutDto): Promise<void> {
    return this.auth.logout(dto.refreshToken);
  }

  @Post('web/login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async webLogin(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() dto: LoginDto,
  ): Promise<WebLoginResponse> {
    assertTrustedWebAuthRequest(request);
    const result = await this.auth.login(dto.email, dto.password);
    setWebRefreshCookie(response, result.tokens.refreshToken);
    return {
      user: result.user,
      ...toWebAccessToken(result.tokens),
    };
  }

  @Post('web/refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async webRefresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WebAccessTokenResponse> {
    assertTrustedWebAuthRequest(request);
    const refreshToken = requireWebRefreshToken(request);

    try {
      const tokens = await this.auth.refresh(refreshToken);
      setWebRefreshCookie(response, tokens.refreshToken);
      return toWebAccessToken(tokens);
    } catch (error: unknown) {
      clearWebRefreshCookie(response);
      throw error;
    }
  }

  @Post('web/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @SkipThrottle()
  async webLogout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    assertTrustedWebAuthRequest(request);
    const refreshToken = optionalWebRefreshToken(request);
    if (refreshToken) await this.auth.logout(refreshToken);
    clearWebRefreshCookie(response);
  }

  @Post('oauth/google')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async googleOAuth(@Body() dto: GoogleOAuthDto): Promise<LoginResponse> {
    return this.auth.googleOAuth(dto.idToken);
  }

  /** Bootstrap-only GET: never exposes DOB. Requires valid JWT, not adult eligibility. */
  @Get('age-eligibility')
  @UseGuards(JwtAuthGuard)
  @SkipAdultEligibility()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async ageEligibilityStatus(@CurrentUser('id') userId: string): Promise<AgeEligibilityStatus> {
    return this.adultEligibility.statusForUser(userId);
  }

  @Patch('age-eligibility')
  @UseGuards(JwtAuthGuard)
  @SkipAdultEligibility()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async completeAge(
    @CurrentUser('id') userId: string,
    @Body() dto: AgeCompletionDto,
  ): Promise<{ eligible: true }> {
    await this.auth.completeAge(userId, dto.dateOfBirth);
    return { eligible: true };
  }

  @Get('terms-acceptance')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async ugcTermsAcceptanceStatus(
    @CurrentUser('id') userId: string,
  ): Promise<UgcTermsAcceptanceStatus> {
    return this.ugcTermsAcceptance.status(userId);
  }

  @Post('terms-acceptance')
  @HttpCode(HttpStatus.OK)
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async acceptUgcTerms(
    @CurrentUser('id') userId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: false } })) dto: AcceptUgcTermsDto,
  ): Promise<UgcTermsAcceptanceStatus> {
    return this.ugcTermsAcceptance.accept(userId, dto);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @SkipAdultEligibility()
  @SkipThrottle()
  async me(@CurrentUser('id') userId: string): Promise<AuthenticatedUser> {
    return this.auth.me(userId);
  }
}
