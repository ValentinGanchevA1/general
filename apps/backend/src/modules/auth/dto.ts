import type { ForgotPasswordRequest, ResetPasswordRequest } from '@g88/shared';
import { IsEmail, IsString, IsOptional, IsBoolean, MinLength, MaxLength, Matches, IsByteLength } from 'class-validator';

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @IsByteLength(0, 72)
  password!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(50)
  displayName!: string;

  /** Required by AuthService when NEXUS_REQUIRE_ADULT_AGE=true. */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateOfBirth?: string;
}

export class AgeCompletionDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateOfBirth!: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}

export class LogoutDto {
  @IsString()
  refreshToken!: string;
}

export class GoogleOAuthDto {
  @IsString()
  idToken!: string;
}


export class ForgotPasswordDto implements ForgotPasswordRequest {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto extends ForgotPasswordDto implements ResetPasswordRequest {
  @IsString()
  @Matches(/^\d{8}$/)
  resetCode!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  @IsByteLength(0, 72)
  newPassword!: string;
}


export class AcceptUgcTermsDto {
  @IsBoolean()
  accepted!: boolean;

  @IsString()
  @MaxLength(64)
  termsVersion!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  termsSha256!: string;
}
