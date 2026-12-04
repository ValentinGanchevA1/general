import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';

import { AuthService } from './auth.service';
import { UgcTermsController } from './ugc-terms.controller';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AdultEligibilityService } from './adult-eligibility.service';
import { PasswordResetMailer } from './password-reset-mailer';
import { PasswordResetService } from './password-reset.service';
import { UgcTermsAcceptanceService } from './ugc-terms-acceptance.service';
import { SessionRevocationNotifier } from './session-revocation-notifier';

import { PresencePrivacyNotifier } from './presence-privacy-notifier';

@Module({
  imports: [
    PassportModule,
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: process.env.JWT_SECRET!,
        signOptions: { expiresIn: '15m' },
      }),
    }),
  ],
  providers: [AuthService, JwtStrategy, JwtAuthGuard, AdultEligibilityService, PasswordResetMailer, PasswordResetService, SessionRevocationNotifier, PresencePrivacyNotifier, UgcTermsAcceptanceService],
  controllers: [AuthController, UgcTermsController],
  exports: [JwtModule, AuthService, JwtAuthGuard, AdultEligibilityService, PasswordResetMailer, SessionRevocationNotifier, PresencePrivacyNotifier, UgcTermsAcceptanceService],
})
export class AuthModule {}
