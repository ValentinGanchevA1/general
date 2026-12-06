import { Body, Controller, Get, HttpCode, Post, UseGuards, ValidationPipe } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { UgcTermsAcceptanceStatus } from '@g88/shared';
import { CurrentUser } from './current-user.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AcceptUgcTermsDto } from './dto';
import { UgcTermsAcceptanceService } from './ugc-terms-acceptance.service';

@Controller('auth')
@UseGuards(JwtAuthGuard)
export class UgcTermsController {
  constructor(private readonly terms: UgcTermsAcceptanceService) {}

  @Get(['terms-acceptance', 'ugc-terms'])
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  status(@CurrentUser('id') userId: string): Promise<UgcTermsAcceptanceStatus> {
    return this.terms.status(userId);
  }

  @Post(['terms-acceptance', 'ugc-terms/accept'])
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  accept(
    @CurrentUser('id') userId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, transformOptions: { enableImplicitConversion: false } })) dto: AcceptUgcTermsDto,
  ): Promise<UgcTermsAcceptanceStatus> {
    return this.terms.accept(userId, dto);
  }
}
